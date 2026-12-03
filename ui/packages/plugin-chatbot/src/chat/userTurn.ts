/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a user turn carries besides the person's own words, and how the
 * bubble tells the two apart (objectstack#39249).
 *
 * A turn with attachments carries three things the person did not type:
 *
 *  - the stored files, as the AI SDK's `file` parts ({@link ChatFilePart}):
 *    the bubble draws them, an image as a thumbnail and any other file as a
 *    chip, each opening the stored file;
 *  - a MODEL NOTE: text only the agent needs (a spreadsheet parsed in the
 *    page, a file that was not sent and why). It rides the turn as its own
 *    text part, marked with {@link MODEL_NOTE_PROVIDER_METADATA}, so the
 *    server joins it to the turn's text like any other text part while the
 *    bubble, which draws only the person's words, never shows it;
 *  - the attachments that are NOT file parts, as one
 *    {@link LOCAL_ATTACHMENTS_PART_TYPE} data part: a spreadsheet read in the
 *    page, and every file that was not sent, with why. The bubble draws them
 *    as chips and says, in the console's language, why a file was not sent.
 *
 * The bubble draws what it is given: the marker is a property of the part,
 * set where the note is made, never a pattern read out of the text.
 */
import type { AnyPart } from '../toolResultParsers';

/** A JSON value a {@link ChatFilePart}'s `providerMetadata` may hold. */
export type ChatFileJsonValue =
  | null
  | string
  | number
  | boolean
  | ChatFileJsonValue[]
  | { [key: string]: ChatFileJsonValue };

/**
 * A file the user turn carries, already stored where the server can read it:
 * the AI SDK's own `file` UI part, declared here structurally so this package
 * does not republish the pinned SDK type. The send passes it to the SDK as is,
 * so it reaches the chat route inside the user message's `parts`, before the
 * text part, with every field below intact.
 *
 * `url` names the stored file — never an inline data URL, which would put the
 * bytes into the request body and into the stored conversation.
 * `providerMetadata` carries what the host's agent needs to find the file again
 * (the console puts its `sys_file` id under `objectstack.fileId`).
 */
export interface ChatFilePart {
  type: 'file';
  mediaType: string;
  filename?: string;
  url: string;
  providerMetadata?: Record<string, Record<string, ChatFileJsonValue>>;
}

/** The mark on a text part that only the agent reads. */
export const MODEL_NOTE_PROVIDER_METADATA = { objectstack: { modelNote: true } } as const;

/** The data part naming a turn's attachments that are not file parts. */
export const LOCAL_ATTACHMENTS_PART_TYPE = 'data-local-attachments';

/**
 * What became of an attachment that is not a file part:
 *  - `read_in_page` — a spreadsheet parsed in the page and briefed to the agent;
 *  - `not_read` — a spreadsheet that could not be parsed, or one past the
 *    number read per message;
 *  - `too_large` — over the upload cap, not sent;
 *  - `unsupported` — of a type the chat does not read, not sent;
 *  - `upload_failed` — its upload failed, not sent.
 */
export type ChatLocalAttachmentState = 'read_in_page' | 'not_read' | 'too_large' | 'unsupported' | 'upload_failed';

const LOCAL_ATTACHMENT_STATES: ReadonlySet<string> = new Set<ChatLocalAttachmentState>([
  'read_in_page',
  'not_read',
  'too_large',
  'unsupported',
  'upload_failed',
]);

/** One attachment the turn names that is not a file part. */
export interface ChatLocalAttachment {
  name: string;
  state: ChatLocalAttachmentState;
}

/** A stored file the bubble draws: the `file` part's address, type and name. */
export interface ChatMessageAttachment {
  url: string;
  mediaType: string;
  filename?: string;
}

/** What a host adds to a user turn besides its words and its file parts. */
export interface ChatTurnExtras {
  /** Text the agent is sent after the person's words, never drawn in the bubble. */
  modelNote?: string;
  /** The turn's attachments that are not file parts, drawn as chips in the bubble. */
  localAttachments?: readonly ChatLocalAttachment[];
}

/** A part of the user message the send hands the AI SDK. */
export type UserTurnPart =
  | ChatFilePart
  | { type: 'text'; text: string; providerMetadata?: typeof MODEL_NOTE_PROVIDER_METADATA }
  | { type: typeof LOCAL_ATTACHMENTS_PART_TYPE; data: { files: ChatLocalAttachment[] } };

/**
 * The parts of a user turn, in the order the SDK itself puts them: the files,
 * then the person's words, then the model note (separated from the words by a
 * blank line, since the server joins a message's text parts as they are),
 * then the local attachments. Empty when the turn carries nothing to send.
 */
export function userTurnParts(
  text: string,
  fileParts: readonly ChatFilePart[] | undefined,
  extras: ChatTurnExtras | undefined,
): UserTurnPart[] {
  const parts: UserTurnPart[] = (fileParts ?? []).map((part) => ({ ...part }));
  if (text) parts.push({ type: 'text', text });
  const note = extras?.modelNote?.trim();
  if (note) {
    parts.push({
      type: 'text',
      text: text ? `\n\n${note}` : note,
      providerMetadata: MODEL_NOTE_PROVIDER_METADATA,
    });
  }
  const local = extras?.localAttachments ?? [];
  if (local.length > 0) {
    parts.push({ type: LOCAL_ATTACHMENTS_PART_TYPE, data: { files: local.map((f) => ({ ...f })) } });
  }
  return parts;
}

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Is this text part a model note ({@link MODEL_NOTE_PROVIDER_METADATA})? */
export function isModelNotePart(part: AnyPart): boolean {
  const meta = asRecord(asRecord((part as { providerMetadata?: unknown }).providerMetadata)?.objectstack);
  return meta?.modelNote === true;
}

/**
 * Is `url` an address the bubble may put in a link and an image: a path on
 * this origin (`/…`, never the protocol-relative `//…`) or an `http:` /
 * `https:` URL? Every other scheme (`data:`, `blob:`, `javascript:`, …) and
 * any other relative form is not.
 */
function isDrawableUrl(url: string): boolean {
  if (url.startsWith('/')) return !url.startsWith('//') && !url.startsWith('/\\');
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The stored chat attachments a message carries as `file` parts, in order.
 * A part counts only as the chat route itself counts one (cloud
 * `chatFileRefsOf`): it names its stored file under
 * `providerMetadata.objectstack.fileId`. Its `url` must also be one the
 * bubble may draw ({@link isDrawableUrl}); any other file part is skipped.
 */
export function extractFileAttachments(parts: readonly AnyPart[]): ChatMessageAttachment[] {
  const files: ChatMessageAttachment[] = [];
  for (const part of parts) {
    if (part.type !== 'file') continue;
    const raw = part as Record<string, unknown>;
    const fileId = asRecord(asRecord(raw.providerMetadata)?.objectstack)?.fileId;
    if (typeof fileId !== 'string' || !fileId.trim()) continue;
    const url = typeof raw.url === 'string' ? raw.url.trim() : '';
    if (!url || !isDrawableUrl(url)) continue;
    files.push({
      url,
      mediaType: typeof raw.mediaType === 'string' ? raw.mediaType : '',
      ...(typeof raw.filename === 'string' && raw.filename ? { filename: raw.filename } : {}),
    });
  }
  return files;
}

/** The attachments a message names in its {@link LOCAL_ATTACHMENTS_PART_TYPE} part; entries of another shape are skipped. */
export function extractLocalAttachments(parts: readonly AnyPart[]): ChatLocalAttachment[] {
  const part = parts.filter((p) => p.type === LOCAL_ATTACHMENTS_PART_TYPE).pop();
  const files = asRecord(part?.data)?.files;
  if (!Array.isArray(files)) return [];
  const out: ChatLocalAttachment[] = [];
  for (const entry of files) {
    const rec = asRecord(entry);
    if (!rec || typeof rec.name !== 'string' || !rec.name) continue;
    if (typeof rec.state !== 'string' || !LOCAL_ATTACHMENT_STATES.has(rec.state)) continue;
    out.push({ name: rec.name, state: rec.state as ChatLocalAttachmentState });
  }
  return out;
}
