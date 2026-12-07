// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine, IStorageService } from '@objectstack/spec/contracts';
import { StorageMetadataStore, type FileRecord } from './metadata-store.js';

/**
 * The server-side read of one stored image that no record owns — the bytes
 * behind the branding logo door (`GET /api/v1/branding/logo`,
 * `@objectstack/service-settings`), and nothing else.
 *
 * ## No door, no ACL change
 *
 * This is an in-process verb registered as the {@link STANDALONE_IMAGE_SERVICE}
 * service. It mounts no route, writes no row, and never changes `sys_file.acl`:
 * the file stays `acl: 'private'`, and the storage download doors judge it
 * exactly as before (an anonymous caller is refused there). Which file id is
 * read is the CALLER's decision — the branding door reads only the id the saved
 * `branding.logo_url` names — so the safety of a public answer rests on the
 * caller never taking the id from a request.
 *
 * ## What is served, judged on every read
 *
 * A file is read only when ALL of these hold, else the read is refused with
 * the reason, and no byte leaves:
 *
 *  1. the id has the shape of a `sys_file` id (no path, no query);
 *  2. the row exists and is `committed`, with no orphan tombstone;
 *  3. no record owns it, now or before: not the attachments scope, no field
 *     reference (`ref_*`), no releasing record (`released_ref_*`). A record's
 *     file is governed by that record's read rule, never by a setting;
 *  4. it is at most {@link STANDALONE_IMAGE_MAX_BYTES}, by its row and by the
 *     bytes actually read;
 *  5. its name carries an image extension (`png`, `jpg`/`jpeg`, `webp`,
 *     `svg`) AND its content is that same image type, judged from the bytes
 *     ({@link sniffImageType}), never from the stored `mime_type`, which the
 *     uploader declared.
 *
 * The content type handed back is the sniffed one, so a caller serves what the
 * bytes are, not what an upload said they were.
 */

/** The service name the reader is registered under. */
export const STANDALONE_IMAGE_SERVICE = 'storage.standalone-image';

/** The largest image this reader serves: 1 MB. */
export const STANDALONE_IMAGE_MAX_BYTES = 1024 * 1024;

/** The image types this reader serves. */
export type StandaloneImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';

/** The file-name extensions it accepts, each with the one type its content must be. */
const IMAGE_EXTENSIONS: ReadonlyMap<string, StandaloneImageType> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
]);

/** Why a read was refused. */
export type StandaloneImageRefusal =
  | 'not_found'
  | 'not_committed'
  | 'record_owned'
  | 'too_large'
  | 'not_an_image';

/** A served image: its bytes, the type its content is, and whose it is. */
export interface StandaloneImage {
  fileId: string;
  contentType: StandaloneImageType;
  bytes: Uint8Array;
  /** `sys_file.organization_id`, `null` when unstamped. */
  organizationId: string | null;
  /** `sys_file.owner_id`, `null` when unrecorded. */
  ownerId: string | null;
}

export type StandaloneImageRead =
  | { ok: true; image: StandaloneImage }
  | { ok: false; refusal: StandaloneImageRefusal };

/** The verb, as registered under {@link STANDALONE_IMAGE_SERVICE}. */
export interface StandaloneImageReader {
  read(fileId: string): Promise<StandaloneImageRead>;
}

/** A `sys_file` id: one path segment of id characters, nothing else. */
const FILE_ID_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  bytes.length >= at + prefix.length && prefix.every((b, i) => bytes[at + i] === b);

/**
 * The SVG document prologue: an optional byte-order mark, then any of an XML
 * declaration, comments and a doctype, then the `svg` root element. Linear:
 * every repetition is bounded by a literal terminator.
 */
const SVG_ROOT = /^﻿?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i;

/**
 * The image type `bytes` IS, judged by content alone: the PNG, JPEG and WebP
 * signatures, or an SVG document root. `null` for anything else.
 */
export function sniffImageType(bytes: Uint8Array): StandaloneImageType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  // RIFF....WEBP
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096));
  return SVG_ROOT.test(head) ? 'image/svg+xml' : null;
}

/** The image type a file name's extension promises, or `null`. */
export function imageTypeOfName(name: string | undefined): StandaloneImageType | null {
  if (typeof name !== 'string') return null;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return IMAGE_EXTENSIONS.get(name.slice(dot + 1).toLowerCase()) ?? null;
}

/** Whether a record owns, or last owned, this file. */
function isRecordOwned(file: FileRecord): boolean {
  return (
    file.scope === 'attachments' ||
    !!file.ref_object || !!file.ref_id || !!file.ref_field ||
    !!file.released_ref_object || !!file.released_ref_id
  );
}

/**
 * Read one standalone image — see the module header for every condition. The
 * row's declared size is checked before any byte is downloaded.
 */
export async function readStandaloneImage(
  store: Pick<StorageMetadataStore, 'getFile'>,
  storage: Pick<IStorageService, 'download'>,
  fileId: string,
): Promise<StandaloneImageRead> {
  if (typeof fileId !== 'string' || !FILE_ID_SHAPE.test(fileId)) return { ok: false, refusal: 'not_found' };
  const file = await store.getFile(fileId);
  if (!file || file.id !== fileId) return { ok: false, refusal: 'not_found' };
  if (file.status !== 'committed' || file.deleted_at) return { ok: false, refusal: 'not_committed' };
  if (isRecordOwned(file)) return { ok: false, refusal: 'record_owned' };
  if (typeof file.size === 'number' && file.size > STANDALONE_IMAGE_MAX_BYTES) return { ok: false, refusal: 'too_large' };
  const promised = imageTypeOfName(file.name);
  if (promised === null) return { ok: false, refusal: 'not_an_image' };
  const bytes = new Uint8Array(await storage.download(file.key));
  if (bytes.byteLength > STANDALONE_IMAGE_MAX_BYTES) return { ok: false, refusal: 'too_large' };
  const sniffed = sniffImageType(bytes);
  if (sniffed === null || sniffed !== promised) return { ok: false, refusal: 'not_an_image' };
  return {
    ok: true,
    image: {
      fileId,
      contentType: sniffed,
      bytes,
      organizationId: file.organization_id ?? null,
      ownerId: file.owner_id ?? null,
    },
  };
}

/**
 * The reader the storage plugin registers. Both sources are read per call:
 * the data engine registers after this plugin's `init()`, and an adapter save
 * swaps the storage instance the plugin holds.
 */
export function createStandaloneImageReader(
  getEngine: () => IDataEngine | null,
  getStorage: () => Pick<IStorageService, 'download'>,
): StandaloneImageReader {
  return {
    read: (fileId) => readStandaloneImage(new StorageMetadataStore(getEngine()), getStorage(), fileId),
  };
}
