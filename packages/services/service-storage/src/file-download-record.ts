// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which served link is a download, and what the ledger is told about it.
 *
 * A preview and a download open through the same doors, so the caller says
 * which one it is, in the `purpose` query parameter of the two download doors
 * (`GET /files/:fileId/url` and `GET /files/:fileId`):
 *
 *  - `view`: the page shows the file. Not a download.
 *  - `download`: the person takes a copy.
 *  - `open`: the browser is left to open the link. A type it renders in place
 *    is a view; any other type it saves, so that is a download.
 *
 * A request that says nothing is judged by its door. The JSON door hands out a
 * link, so it counts as a download. The redirect door is the address of an
 * `<img>` and of a plain link, so it is read as `open`, and an image is always
 * a view there: an SVG is drawn by an `<img>` and saved by a link.
 *
 * An API key has no screen: whatever it asks for is a copy, whatever it says,
 * the PDF copy of the preview doors included.
 *
 * The declaration is attribution, never access: who may download is
 * `authorizeDownload`'s, unchanged by it. A signed-in person who saves what
 * they were shown leaves a view.
 *
 * The row is `@objectstack/plugin-audit`'s (`file-download-audit.ts`), reached
 * through the `audit` slot. The event is declared here structurally, so neither
 * package depends on the other, as the data export door does.
 */

import type { IHttpRequest } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { FileRecord } from './metadata-store.js';
import { isInlineContentType } from './served-bytes-policy.js';

/** The values of the download doors' `purpose` parameter. */
export const DOWNLOAD_PURPOSES = ['view', 'download', 'open'] as const;
export type DownloadPurpose = (typeof DOWNLOAD_PURPOSES)[number];

/** The declared purpose: `undefined` when none is, `null` when it is none of {@link DOWNLOAD_PURPOSES}. */
export function declaredPurpose(query: Record<string, unknown> | undefined): DownloadPurpose | undefined | null {
  const raw = query?.purpose;
  if (raw === undefined) return undefined;
  return DOWNLOAD_PURPOSES.find((purpose) => purpose === raw) ?? null;
}

/** Whether a signed-in session's request at a download door takes a copy (see the module header). */
export function isDownload(door: 'json' | 'redirect', purpose: DownloadPurpose | undefined, file: FileRecord): boolean {
  if (purpose === 'view') return false;
  if (purpose === 'download') return true;
  if (purpose === undefined) {
    if (door === 'json') return true;
    if (/^image\//i.test(String(file.mime_type ?? ''))) return false;
  }
  return !isInlineContentType(file.mime_type);
}

/** How the caller got the link: `FileDownloadVia` of plugin-audit. */
export type DownloadVia = 'session' | 'api_key' | 'record_file_read';

/** The `audit` slot member this package calls, and its event: plugin-audit's `FileDownloadAuditEvent`. */
export interface FileDownloadAuditSurface {
  recordFileDownload(event: {
    context: Partial<Pick<ExecutionContext, 'userId' | 'actor' | 'tenantId' | 'performedBy' | 'impersonatedBy'>>;
    file: { id: string; name?: string; mimeType?: string; size?: number; organizationId?: string };
    record?: { object: string; id: string; field?: string };
    recordCount?: number;
    via: DownloadVia;
    rendition?: 'pdf' | 'watermarked';
  }): Promise<void>;
}

/**
 * What a door handed out. The preview doors tell only of the PDF copy they gave
 * an API key; a watermarked copy is always a download, and always a session's.
 */
export type ServedLink =
  | { door: 'json' | 'redirect'; purpose: DownloadPurpose | undefined }
  | { door: 'preview'; rendition: 'pdf' }
  | { door: 'watermarked'; rendition: 'watermarked' };

/**
 * A storage door handed `file` out: record it when that was a download. Bound
 * by `composeStorageRoutes` with the other seams. Never throws: a ledger that
 * cannot be written does not stop a download.
 */
export type ServedFileRecorder = (req: IHttpRequest, file: FileRecord, served: ServedLink) => Promise<void>;
