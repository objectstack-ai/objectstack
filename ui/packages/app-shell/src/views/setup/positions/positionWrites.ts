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
 *  - ADR-0168 D3.2 — an installed app's position is adjusted through the
 *    app pair's `position_extension` row ({@link adjustPosition}), and the
 *    row is written ONLY by the server's door
 *    `PUT /api/v1/security/positions/:name/adjustment` with
 *    `{ addSets?, removeSets?, parentVersion? }`: the generic item doors
 *    refuse it. The page reads the row as authored first (never over a
 *    foreign draft, or one it cannot read), works out the difference as
 *    edited, and sends it whole, pinned to the version read (`null` on a
 *    first write): a row that moved in between is refused
 *    `409 RESOURCE_CONFLICT` with `reason: 'changed_meanwhile'` ({@link isWriteConflict}). Both lists empty,
 *    and 「恢复应用默认」, delete the row. ⛔ The app's `position` item is
 *    never written, and the pair's id is the ensure door's answer. S11's
 *    single permission is two writes in order — the supplemental set, then
 *    the row's entry ({@link addSinglePermission}).
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import { actionErrorDetail } from '@object-ui/core';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { errorCodeIs } from '@object-ui/types';
import {
  authoredBuffer,
  extractDraftBody,
  readSaveAdvisories,
  type AuthoredLayers,
  type MetadataClient,
  type RuntimeAuthoringIssue,
} from '@object-ui/data-objectstack';
import { apiBase } from '../../../utils/apiBase.js';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import { withHeldSaveAdvisories, type HeldStep } from '../../../providers/saveAdvisoryToast.js';
import {
  draftReceiptVersion,
  isDraftReadUnresolved,
  isDraftVersionConflict,
  readDraftForSave,
  type DraftPin,
  loadDraftPinSchemas,
} from '../../metadata-admin/draftVersionGuard.js';
import { publishCreated, publishedPinOfLayers } from '../../studio-design/studioSaveBar.js';
import { readSetForWrite, writeSetLive, deleteSet } from '../permission-sets/permissionSetWrites.js';
import {
  definitionOf,
  extensionBodyOf,
  nextExtension,
  withSinglePermission,
  withoutObject,
  type ExtensionChange,
  type PositionExtensionBody,
  type SinglePermission,
} from './positionsModel.js';

const TYPE = 'position';

type WriteClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft'>;

/** What a write did. */
export type PositionWriteOutcome =
  /** `advisories`: what a saved adjustment breaks, present only when something. */
  | { kind: 'published'; advisories?: RuntimeAuthoringIssue[] }
  | { kind: 'refused'; error: unknown };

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
  // objectstack#42683: the draft's advisories wait for the publish's answer.
  return withHeldSaveAdvisories({ type, name: target.name }, () => writeItemLiveNow(client, type, target), landedLive);
}

async function writeItemLiveNow(client: WriteClient, type: string, target: LiveWriteTarget): Promise<PositionWriteOutcome> {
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

/**
 * Whether a refusal is a concurrent edit, told by its code, never its prose:
 * an item door's version pin (`409 METADATA_CONFLICT`), or the adjustment
 * door's (`409 RESOURCE_CONFLICT`, `reason: 'changed_meanwhile'`).
 */
export function isWriteConflict(error: unknown): boolean {
  if (isDraftVersionConflict(error)) return true;
  const e = error as { status?: unknown; reason?: unknown } | null | undefined;
  return e?.status === 409 && errorCodeIs(error, 'RESOURCE_CONFLICT') && e.reason === CHANGED_MEANWHILE;
}

/** The adjustment door's reason for a row that moved after the change was read. */
const CHANGED_MEANWHILE = 'changed_meanwhile';

/**
 * The server's sentence out of a refusal, or `''` when it gave none: the
 * sentence the producer marked for the person (`userMessage`, ADR-0112,
 * already in the request's language) when it sent one, else the diagnostic
 * `message`. Every Setup and Studio access editor words a refused write
 * through this one reader.
 */
export function refusalSentence(error: unknown): string {
  const marked = (error as { userMessage?: unknown } | null | undefined)?.userMessage;
  if (typeof marked === 'string' && marked.trim() !== '') return marked;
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

// ─── Phase 2: the `position_extension` row (objectstack#41800, ADR-0168 D3.2) ─

/** The type of the row an adjustment writes. ⛔ The app's `position` item is never written. */
export const POSITION_EXTENSION_TYPE = 'position_extension';

/** What the adjustment door is sent: the difference as edited, whole, and the version it was made against. */
export interface PositionAdjustmentRequest {
  addSets?: Array<{ name: string; package?: string }>;
  removeSets?: string[];
  /** The stored row's version the change was made against; `null`: none was stored. Absent: not pinned. */
  parentVersion?: string | null;
}

/**
 * What the extension writes need beside the item reads: the app's paired
 * customization package — ⛔ its id is the ensure door's answer
 * (`POST /packages/:id/ensure-customization`), never a `.custom` spelled
 * here — where the row is read, and the server's adjustment door, the row's
 * one write ({@link submitPositionAdjustment}).
 */
export interface AdjustIo {
  ensurePair: (appPackageId: string) => Promise<{ packageId: string }>;
  submit: (position: string, request: PositionAdjustmentRequest) => Promise<PositionWriteOutcome>;
}

type ExtensionClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft' | 'layered'>;

/** What an adjustment did: written, refused, or not attempted over a pending or unreadable draft. */
export type AdjustOutcome = PositionWriteOutcome | Extract<PositionForWrite, { kind: 'pending-draft' | 'draft-unreadable' }>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The adjustment door's URL for a position. The door takes no query. */
export function positionAdjustmentDoorUrl(position: string): string {
  return `${apiBase()}/security/positions/${encodeURIComponent(position)}/adjustment`;
}

/**
 * Send a position's difference to the server's adjustment door. A refusal
 * comes back as an error carrying the answer's `status`, `code` and
 * sentence, so {@link isWriteConflict} and {@link refusalSentence} read it
 * as they read an item door's. The door has no SDK method, so it is called
 * as the permission-set adjustment door is (`permissionSetAdjustmentWrites.ts`).
 */
export async function submitPositionAdjustment(
  position: string,
  request: PositionAdjustmentRequest,
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = (input, init) =>
    createAuthenticatedFetch()(input, init),
): Promise<PositionWriteOutcome> {
  try {
    const res = await fetchImpl(positionAdjustmentDoorUrl(position), {
      method: 'PUT',
      credentials: 'include',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      // ⛔ Only the keys the request declares; the door refuses any other.
      body: JSON.stringify(request),
    });
    const json: unknown = await res.json().catch(() => null);
    if (res.ok && !(isRecord(json) && json.success === false)) {
      const advisories = readSaveAdvisories(isRecord(json) ? json.data : undefined);
      return { kind: 'published', ...(advisories.length > 0 ? { advisories } : {}) };
    }
    const error = isRecord(json) && isRecord(json.error) ? json.error : null;
    const code = typeof error?.code === 'string' ? error.code : undefined;
    const details = error && isRecord(error.details) ? error.details : {};
    const reason = typeof details.reason === 'string' ? details.reason : undefined;
    const userMessage = typeof error?.userMessage === 'string' && error.userMessage.trim() !== '' ? error.userMessage : undefined;
    return {
      kind: 'refused',
      error: Object.assign(new Error(actionErrorDetail(json, '')), {
        status: res.status,
        ...(code ? { code } : {}),
        ...(reason ? { reason } : {}),
        ...(userMessage ? { userMessage } : {}),
        body: json,
      }),
    };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** The version a read's published pin names: `null` for the first-write pin, `undefined` for none. */
function versionOfPin(pin: DraftPin | null): string | null | undefined {
  if (pin === null) return undefined;
  return 'ifMatch' in pin ? pin.ifMatch : null;
}

/**
 * Change the adjustment of an app's position: read the row as authored at the
 * pair (none on a first write), never over a foreign pending draft or one the
 * caller cannot read, then send the edited difference to the door pinned to
 * the version read. A change that leaves both lists empty deletes the row
 * (the server refuses to store it empty), as does 「恢复应用默认」: the
 * position is the app's declaration again. The server stamps `basedOn`.
 */
export async function adjustPosition(
  client: ExtensionClient,
  io: AdjustIo,
  target: { position: string; appPackageId: string; change: ExtensionChange },
): Promise<AdjustOutcome> {
  try {
    const { packageId } = await io.ensurePair(target.appPackageId);
    const read = await readItemForWrite(client, POSITION_EXTENSION_TYPE, target.position, packageId);
    if (read.kind === 'pending-draft' || read.kind === 'draft-unreadable') return read;
    const current = read.kind === 'read' ? extensionBodyOf(read.body, target.position) : null;
    const next = nextExtension(current, target.position, target.change, null);
    if (next === null && current === null) return { kind: 'published' };
    const parentVersion = read.kind === 'read' ? versionOfPin(read.pin) : null;
    return await io.submit(target.position, {
      ...(next?.addSets ? { addSets: next.addSets } : {}),
      ...(next?.removeSets ? { removeSets: next.removeSets } : {}),
      ...(parentVersion !== undefined ? { parentVersion } : {}),
    });
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** What 「添加权限」 did: its two writes in order (S11). */
export type SinglePermissionOutcome =
  | { kind: 'published' }
  /** Write (1), the supplemental set, was refused: nothing changed. */
  | { kind: 'set-refused'; error: unknown }
  /** The supplemental set has a draft pending from elsewhere: nothing written. */
  | { kind: 'set-pending-draft' }
  /**
   * Write (1) landed, write (2) — the reference on the position — did not.
   * The set is used by no position, so it grants nothing to anyone; the page
   * says so and offers the retry, which is write (2) alone.
   */
  | { kind: 'reference-refused'; outcome: Exclude<AdjustOutcome, { kind: 'published' }> };

/**
 * objectstack#44018: the position's supplemental set is written by this page,
 * with the one object the admin picked, and it is a step of the change: the
 * position's other sets give the rest. The authoring gate judges that set
 * alone, so its advice to the author of a set (English, with machine names)
 * is not advice this admin can use. Only a finding with a sentence for the
 * person who saved is announced.
 */
const SUPPLEMENTAL_SET_STEP: HeldStep = {
  resolves: (finding) => !finding.userMessage?.trim(),
};

/**
 * S11: (1) the position's supplemental set — an ordinary customer set,
 * created on its first single permission or extended with the next one —
 * then (2) the `position_extension` entry that adds it, with its package
 * (R6). (2) is skipped when the position already lists the set.
 */
export async function addSinglePermission(
  client: ExtensionClient,
  io: AdjustIo,
  target: {
    position: string;
    appPackageId: string;
    set: { name: string; label: string; packageId: string; exists: boolean };
    referenced: boolean;
    grant: SinglePermission;
  },
): Promise<SinglePermissionOutcome> {
  return withHeldSaveAdvisories(
    { type: 'permission', name: target.set.name },
    () => addSinglePermissionNow(client, io, target),
    // The set is live in both: a refused reference leaves write (1) standing.
    (outcome) => outcome.kind === 'published' || outcome.kind === 'reference-refused',
    SUPPLEMENTAL_SET_STEP,
  );
}

async function addSinglePermissionNow(
  client: ExtensionClient,
  io: AdjustIo,
  target: Parameters<typeof addSinglePermission>[2],
): Promise<SinglePermissionOutcome> {
  const { set } = target;
  try {
    if (set.exists) {
      const read = await readSetForWrite(client, set.name, set.packageId);
      if (read?.pendingDraft) return { kind: 'set-pending-draft' };
      const body = read?.body ?? { name: set.name, label: set.label };
      const objects = withSinglePermission(body.objects as Record<string, Record<string, unknown>> | undefined, target.grant);
      const written = await writeSetLive(client, {
        name: set.name,
        packageId: set.packageId,
        body: { ...body, objects },
        pin: read?.pin ?? null,
        ...(read ? {} : { create: true }),
      });
      if (written.kind === 'refused') return { kind: 'set-refused', error: written.error };
    } else {
      const written = await writeSetLive(client, {
        name: set.name,
        packageId: set.packageId,
        create: true,
        body: { name: set.name, label: set.label, objects: withSinglePermission(undefined, target.grant) },
      });
      if (written.kind === 'refused') return { kind: 'set-refused', error: written.error };
    }
  } catch (error) {
    return { kind: 'set-refused', error };
  }
  if (target.referenced) return { kind: 'published' };
  return attachSupplementalSet(client, io, target);
}

/** S11 write (2) alone: the position adds its supplemental set — the retry after a partial failure. */
export async function attachSupplementalSet(
  client: ExtensionClient,
  io: AdjustIo,
  target: { position: string; appPackageId: string; set: { name: string; packageId: string } },
): Promise<SinglePermissionOutcome> {
  const outcome = await adjustPosition(client, io, {
    position: target.position,
    appPackageId: target.appPackageId,
    change: { kind: 'add', name: target.set.name, package: target.set.packageId },
  });
  return outcome.kind === 'published' ? { kind: 'published' } : { kind: 'reference-refused', outcome };
}

/** What removing a single permission did. */
export type RemoveSingleOutcome =
  | { kind: 'published' }
  | { kind: 'refused'; error: unknown }
  | { kind: 'set-pending-draft' }
  /** The reference is gone but the emptied set was not deleted: it is used by no position and grants nothing. */
  | { kind: 'set-left'; error: unknown };

/**
 * Remove one object's grants from the supplemental set. Removing the last one
 * drops the position's reference first, then deletes the set, so no position
 * is left naming a set that is gone.
 */
export async function removeSinglePermission(
  client: ExtensionClient,
  io: AdjustIo,
  target: { position: string; appPackageId: string; set: { name: string; packageId: string }; object: string },
): Promise<RemoveSingleOutcome> {
  return withHeldSaveAdvisories(
    { type: 'permission', name: target.set.name },
    () => removeSinglePermissionNow(client, io, target),
    landedLive,
    SUPPLEMENTAL_SET_STEP,
  );
}

async function removeSinglePermissionNow(
  client: ExtensionClient,
  io: AdjustIo,
  target: Parameters<typeof removeSinglePermission>[2],
): Promise<RemoveSingleOutcome> {
  try {
    const read = await readSetForWrite(client, target.set.name, target.set.packageId);
    if (read?.pendingDraft) return { kind: 'set-pending-draft' };
    const objects = withoutObject(read?.body.objects as Record<string, Record<string, unknown>> | undefined, target.object);
    if (read && Object.keys(objects).length > 0) {
      const written = await writeSetLive(client, {
        name: target.set.name,
        packageId: target.set.packageId,
        body: { ...read.body, objects },
        pin: read.pin,
      });
      return written.kind === 'published' ? written : { kind: 'refused', error: written.error };
    }
    const dropped = await adjustPosition(client, io, {
      position: target.position,
      appPackageId: target.appPackageId,
      change: { kind: 'drop-added', name: target.set.name },
    });
    if (dropped.kind !== 'published') return { kind: 'refused', error: 'error' in dropped ? dropped.error : dropped.kind };
    const deleted = await deleteSet(client, target.set.name, target.set.packageId);
    return deleted.kind === 'published' ? deleted : { kind: 'set-left', error: deleted.error };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** 「恢复应用默认」, then — when asked — the supplemental set no position uses any more. */
export async function restoreAppDefault(
  client: ExtensionClient,
  io: AdjustIo,
  target: { position: string; appPackageId: string; deleteSet?: { name: string; packageId: string } | null },
): Promise<AdjustOutcome | { kind: 'set-left'; error: unknown }> {
  const outcome = await adjustPosition(client, io, {
    position: target.position,
    appPackageId: target.appPackageId,
    change: { kind: 'restore-all' },
  });
  if (outcome.kind !== 'published' || !target.deleteSet) return outcome;
  const deleted = await deleteSet(client, target.deleteSet.name, target.deleteSet.packageId);
  return deleted.kind === 'published' ? deleted : { kind: 'set-left', error: deleted.error };
}

export type { PositionExtensionBody };

/** Whether a live write landed: only then may the draft's held advisories be told (objectstack#42683). */
function landedLive(outcome: { kind: string }): boolean {
  return outcome.kind === 'published';
}
