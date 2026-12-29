/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The console's in-page file preview: one dialog for a record's attachments
 * and for a file field's value (decision objectstack#34781, option A).
 *
 * One header (type, name, size and the caller's line; then the actions) over
 * one light ground (objectstack#46128), and five views on it:
 *   - image (PNG, JPEG, GIF, WebP, and SVG): the lightbox's own `img` element.
 *     ⛔ An SVG is never inlined: an `img` element runs no script.
 *   - PDF: the dialog's own pages (`PdfView`, pdf.js), on a phone too. A PDF
 *     it cannot draw (a bucket without CORS, a password, a damaged file) falls
 *     back to an `iframe` on the browser's own viewer, and on a phone to the
 *     new tab, which hands the file to the system viewer.
 *   - plain text: the bytes decoded and drawn as text.
 *   - CSV: the same GBK-aware decode and delimited parser the grid's import
 *     wizard reads with (`delimitedText.ts`), drawn as a table.
 *   - Office (Word, Excel, PowerPoint): the PDF copy the server's preview
 *     door converts, drawn by the PDF view. The door keeps the list of types
 *     it converts; the dialog keeps no second copy. Every file no other view
 *     takes, HTML excepted, is asked of the door, and the door's answer
 *     decides: a type off its list (`PREVIEW_TYPE_UNSUPPORTED`) or a
 *     deployment with no converter (`PREVIEW_NOT_CONFIGURED`) draws the
 *     "unsupported, please download" state, word for word as before the door
 *     existed. The door never waits for a conversion: while it converts it
 *     answers "generating", and the dialog says so and asks again until the
 *     copy is there, the door refuses, or the time the door gives it runs out
 *     (then the busy state, with its retry); closing the dialog or moving to
 *     another file stops the asking (objectstack#42570). A source past the door's cap, a password-protected document, a
 *     conversion that failed and a busy converter (with a retry) are their own
 *     states, each with the download. ⛔ The download always reads the original
 *     file, never the PDF copy.
 * HTML is the "unsupported, please download" state. ⛔ An `iframe` is only
 * ever pointed at a file judged PDF or at the preview door's PDF copy, never at
 * HTML or SVG.
 *
 * Past a size limit (images and PDF 20 MB; text and CSV 2 MB) the dialog draws
 * "too large, please download"; text and CSV show their first 1000 lines. An
 * Office file's limit is the door's own, judged on the server.
 *
 * The preview reads the file through the SAME door as the download: the
 * caller's `resolveUrl` (the attachments panel mints the signed link exactly as
 * its download does) or, by default, the file's own URL — the stable storage
 * endpoint, probed without following its redirect so a refusal reads as the
 * download's refusal. When the browser cannot read a file in the page (a
 * bucket on another origin without the CORS rule the preview needs), the
 * dialog offers the new tab instead.
 *
 * A person who may view a file and not download it (objectstack#46121) gets the
 * same views, read through the preview door, with no download, no print and no
 * way to the file's own address: the new tab is the host's own page
 * (`FilePreviewHostContext`), and a file that no view can draw says whom to
 * ask. The server decides per file. Where the caller's organization restricts
 * downloads (`fileDownloadsRestricted`) the download door is asked before
 * anything is drawn; elsewhere nothing more is asked.
 *
 * Where the organization offers watermarked copies (`watermarkedCopiesOffered`,
 * objectstack#46319), everyone who sees a file may download one, that person
 * too. It is made while they wait; a refusal says why over the file, which
 * stays in sight.
 */

import * as React from 'react';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogTitle,
  FileTypeIcon,
  MobileDialogContent,
  cn,
  useIsMobile,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Droplet, ExternalLink, FileX, Loader2, Lock, Printer, RotateCw, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { LightboxImageView } from './ImageLightbox.js';
import { decodeSpreadsheetText, parseDelimited } from './delimitedText.js';
import { FilePreviewHostContext, isViewOnlyAnswer, isViewOnlyRefusal } from './filePreviewHost.js';
import { PdfView } from './PdfView.js';
import { printPdf } from './pdfPrint.js';
import { fetchWatermarkedCopy, saveWatermarkedCopy, type WatermarkedCopy } from './watermarkedCopy.js';

/** What a link to a file's bytes is asked for: the storage doors' `purpose` parameter. */
export type FileLinkPurpose = 'view' | 'download' | 'open';

/** One file the dialog can show. A `FileValueView` satisfies it as it is. */
export interface FilePreviewItem {
  /**
   * The file's stable identity (a `sys_file` id). With `url`, it is what the
   * dialog remembers a resolved link by, so pass it when there is no `url`.
   */
  id?: string;
  /** Display name; its extension decides the view when no MIME type is known. */
  name: string;
  /** Where the bytes are. Optional when the caller passes `resolveUrl`. */
  url?: string;
  /** Declared MIME type; decides the view when present. */
  mimeType?: string;
  /** Size in bytes, when known: a file past its limit is never fetched. */
  size?: number;
  /** What the header says after the size, such as who uploaded the file and when. */
  detail?: string;
}

export interface FilePreviewDialogProps {
  files: FilePreviewItem[];
  /** Index of the file shown. Controlled, like `ImageLightbox`. */
  index: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called on previous / next (buttons and arrow keys). Without it the set does not move. */
  onIndexChange?: (index: number) => void;
  /**
   * The link the preview reads, minted by the same check as the download.
   * A rejection is the refusal: its `message` is shown as it is, so pass the
   * copy the download would have shown. Default: the file's own `url`.
   *
   * `purpose` says what the link is for, and goes to the download door as it
   * is: `view` (also when absent) to show the file here, `download` to take a
   * copy, `open` for a new tab. The server records a copy in the audit log.
   */
  resolveUrl?: (file: FilePreviewItem, index: number, purpose?: FileLinkPurpose) => Promise<string>;
  /**
   * The link of an Office file's PDF copy, minted by the storage preview door
   * (`GET …/files/:fileId/preview/url`) after the same check as the download.
   * A rejection whose `code` (or `cause.code`) is a `PREVIEW_*` code draws
   * that code's state; any other rejection is the refusal, its `message`
   * shown as it is, so pass the copy the download would have shown.
   * Return the door's `data` as it came: a copy of a workbook cut to its first
   * rows (`truncation`) then says so above the view, and a `generating` answer
   * is asked again after its `retryAfterSeconds`, up to its
   * `giveUpAfterSeconds`. A bare string is a whole copy's link.
   * Default: that same route beside the file's stable storage endpoint.
   */
  resolvePreviewUrl?: (file: FilePreviewItem, index: number) => Promise<string | FilePreviewCopy | FilePreviewGenerating>;
  /** The download. Default: a link to the resolved URL with `download` set. */
  onDownload?: (file: FilePreviewItem, index: number) => void;
  /**
   * Reads the watermarked copy of a file (objectstack#46319), for a host whose
   * requests need its own credentials. Rejects with the sentence to show as the
   * error's `message`. Default: the file's own `…/watermarked` storage route.
   */
  resolveWatermarkedCopy?: (file: FilePreviewItem, signal: AbortSignal) => Promise<WatermarkedCopy>;
  /** The fetch used to read text and CSV, and to probe the default URL. */
  fetchImpl?: typeof fetch;
  /**
   * A side panel about the file shown, such as its comments. A button with the
   * panel's icon and number opens it: beside the file on a computer, over it on
   * a phone. It is offered for every file, one the dialog cannot draw included.
   */
  panel?: FilePreviewPanel;
  /** The host's own control for the file shown, beside its name, such as a menu of its versions. */
  fileControl?: React.ReactNode;
  /** The host's line about the file shown, over it, such as "this is not the latest version". */
  fileNotice?: React.ReactNode;
  /**
   * The dialog is the page itself, a host's own page for one file: it fills the
   * window and offers no close and no new tab.
   */
  page?: boolean;
}

/** The dialog's side panel. Open or closed is the host's to hold. */
export interface FilePreviewPanel {
  /** The button's name. */
  label: string;
  icon: React.ReactNode;
  /** The number beside the icon; absent or zero draws the icon alone. */
  count?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * What the panel shows; it fills its box and draws its own header. `close`
   * closes the panel and puts the focus back on its button. `overFile`: the
   * panel covers the file (a phone), so it needs a way back rather than a ✕.
   */
  render: (close: () => void, overFile: boolean) => React.ReactNode;
}

/**
 * The PDF copy the preview door answers (`GET …/files/:fileId/preview/url`).
 * `truncation` is there when the door converted a cut copy of a workbook:
 * each sheet holds at most `maxSheetRows` rows, the workbook `maxWorkbookRows`.
 */
export interface FilePreviewCopy {
  /** Absent on a link a host minted itself. */
  status?: 'ready';
  url: string;
  truncation?: { maxSheetRows: number; maxWorkbookRows: number };
}

/** The door's other answer (objectstack#42570): the copy is being made, and there is no link yet. */
export interface FilePreviewGenerating {
  status: 'generating';
  /** Ask again after this many seconds. */
  retryAfterSeconds: number;
  /** Stop asking this many seconds after the first ask. */
  giveUpAfterSeconds: number;
}

/**
 * The English copy, as the `en` pack says it: what a host without a loaded
 * catalogue still shows (`t`'s `defaultValue`), never a bare key.
 */
const DEFAULT_COPY: Record<string, string> = {
  'fields.filePreview.title': 'File preview',
  'fields.filePreview.previous': 'Previous file',
  'fields.filePreview.next': 'Next file',
  'fields.filePreview.download': 'Download',
  'fields.filePreview.downloadOriginal': 'Download original',
  'fields.filePreview.downloadWatermarked': 'Download watermarked copy',
  'fields.filePreview.watermarking': 'Adding the watermark…',
  'fields.filePreview.watermarkedFailed': 'The watermarked copy could not be downloaded. Try again in a moment.',
  'fields.filePreview.watermarkedPages': 'The watermarked copy holds only the first {{limit}} pages of this file.',
  'fields.filePreview.watermarkedSheets': 'The watermarked copy holds only the first {{limit}} rows of each sheet.',
  'fields.filePreview.dismiss': 'Dismiss',
  'fields.filePreview.openInNewTab': 'Open in new tab',
  'fields.filePreview.loading': 'Loading preview…',
  'fields.filePreview.tooLarge': 'This file is too large to preview. Please download it.',
  'fields.filePreview.unsupported': 'This file type cannot be previewed. Please download it.',
  'fields.filePreview.denied': 'You do not have access to this file.',
  'fields.filePreview.loadFailed': 'The preview could not be loaded.',
  'fields.filePreview.blocked': 'This file cannot be read in the page. Open it in a new tab instead.',
  'fields.filePreview.pdfOutside': 'On this device, a PDF opens in a new tab or in the device viewer.',
  'fields.filePreview.truncatedRows': 'Showing the first {{limit}} rows.',
  'fields.filePreview.truncatedLines': 'Showing the first {{limit}} lines.',
  'fields.filePreview.truncatedSheets': 'Showing the first {{limit}} rows of each sheet. Download the file for the full content.',
  'fields.filePreview.empty': 'This file is empty.',
  'fields.filePreview.generating': 'Generating the preview…',
  'fields.filePreview.passwordProtected': 'This file is password-protected and cannot be previewed. Please download it.',
  'fields.filePreview.previewFailed': 'A preview of this file could not be generated. Please download it.',
  'fields.filePreview.converterBusy': 'The preview service is busy. Try again in a moment, or download the file.',
  'fields.filePreview.limitReached': "This month's online previews are used up. Please download the file.",
  'fields.filePreview.viewOnlyCannotShow':
    'This file cannot be shown here, and you do not have permission to download it. Ask someone who can edit this record.',
  'fields.filePreview.viewOnlyTryWatermarked': 'This file cannot be shown here. You can download a watermarked copy of it.',
  'fields.filePreview.viewOnlyBusy': 'The preview service is busy. Try again in a moment.',
  'fields.filePreview.viewOnlyLimitReached': "This month's online previews are used up.",
  'fields.filePreview.viewOnlySheets': 'Showing the first {{limit}} rows of each sheet.',
  'fields.filePreview.retry': 'Try again',
  'fields.filePreview.print': 'Print',
  'fields.filePreview.printing': 'Preparing to print…',
  'fields.filePreview.printFailed': 'This file could not be printed.',
  'fields.filePreview.pageOf': 'Page {{current}} of {{total}}',
  'fields.filePreview.previousPage': 'Previous page',
  'fields.filePreview.nextPage': 'Next page',
  'fields.filePreview.zoomIn': 'Zoom in',
  'fields.filePreview.zoomOut': 'Zoom out',
  'fields.filePreview.fitWidth': 'Fit to width',
  'fields.filePreview.find': 'Find in file',
  'fields.filePreview.findPrevious': 'Previous match',
  'fields.filePreview.findNext': 'Next match',
  'fields.filePreview.findClose': 'Close find',
  'fields.filePreview.findNone': 'No match',
  'fields.image.counter': '{{current}} / {{total}}',
};

/** Whether a browser tab shows a file of this type; any other it saves. The server's list decides what is recorded. */
function browserShows(file: FilePreviewItem): boolean {
  const type = essenceOf(file.mimeType);
  return type !== 'image/svg+xml' && (/^(image|audio|video)\//.test(type) || type === 'application/pdf' || type === 'text/plain');
}

/** The type mark: the icon the attachment rows and file fields draw too. */
function FileBadge({ name, mimeType }: { name: string; mimeType?: string }) {
  return (
    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted sm:size-7 sm:rounded-md">
      <FileTypeIcon mimeType={mimeType} name={name} className="size-5 sm:size-4" />
    </span>
  );
}

function sizeText(bytes: number | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type PreviewKind = 'image' | 'pdf' | 'text' | 'csv' | 'office' | 'media' | 'unsupported';

const MB = 1024 * 1024;
const MEDIA_LIMIT_BYTES = 20 * MB;
const TEXT_LIMIT_BYTES = 2 * MB;
const TEXT_ROW_LIMIT = 1000;

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const CSV_TYPES = new Set(['text/csv', 'application/csv', 'text/x-csv', 'text/comma-separated-values']);
/** Types a `.csv` file is commonly uploaded under besides its own. */
const CSV_LOOSE_TYPES = new Set(['', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream']);
const TEXT_EXTENSIONS = new Set(['txt', 'log']);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** A MIME type's essence: lower case, parameters dropped. */
function essenceOf(mimeType?: string): string {
  return (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
}

/**
 * The view a file gets. The declared type decides; the extension only fills
 * in where no type is declared, except for the text views, which draw bytes as
 * text and so cannot execute anything whatever the bytes are.
 *
 * ⛔ HTML is unsupported, never text and never framed. ⛔ PDF needs a PDF
 * signal: the declared type, or the extension when nothing is declared — the
 * `iframe` is the one view that hands bytes to the browser to interpret.
 *
 * Every other file is `office`: a file the storage preview door may convert.
 * The door, not this function, knows which types it converts, and a file off
 * its list comes back as the unsupported state (see the module header).
 */
export function filePreviewKind(file: FilePreviewItem): PreviewKind {
  const type = essenceOf(file.mimeType);
  const ext = extensionOf(file.name);
  if (type === 'text/html' || type === 'application/xhtml+xml' || ext === 'html' || ext === 'htm') return 'unsupported';
  if (CSV_TYPES.has(type) || (ext === 'csv' && CSV_LOOSE_TYPES.has(type))) return 'csv';
  if (type === 'text/plain' || (!type && TEXT_EXTENSIONS.has(ext))) return 'text';
  if (IMAGE_TYPES.has(type) || (!type && IMAGE_EXTENSIONS.has(ext))) return 'image';
  if (type === 'application/pdf' || (!type && ext === 'pdf')) return 'pdf';
  return 'office';
}

/**
 * The view a file gets for a person who may not download it. Audio, video and
 * the rarer pictures are left to the download for everyone else; here the door
 * hands them over to be shown.
 */
function viewOnlyKind(file: FilePreviewItem): PreviewKind {
  const kind = filePreviewKind(file);
  if (kind !== 'office') return kind;
  const type = essenceOf(file.mimeType);
  if (type.startsWith('image/')) return 'image';
  return type.startsWith('video/') || type.startsWith('audio/') ? 'media' : kind;
}

function limitFor(kind: PreviewKind): number {
  // An Office file's cap is the preview door's, configured on the server; audio
  // and video play as they load.
  if (kind === 'office' || kind === 'media') return Number.POSITIVE_INFINITY;
  return kind === 'text' || kind === 'csv' ? TEXT_LIMIT_BYTES : MEDIA_LIMIT_BYTES;
}

/** What the preview door said instead of a PDF copy, as the state it draws. */
type PreviewDoorRefusal = 'unsupported' | 'tooLarge' | 'passwordProtected' | 'previewFailed' | 'converterBusy' | 'limitReached';

/**
 * The preview door's refusal codes (`service-storage`'s `preview-copy.ts`),
 * each to the state it draws. A code the dialog does not know is a failure.
 */
const PREVIEW_DOOR_CODES: Record<string, PreviewDoorRefusal> = {
  PREVIEW_NOT_CONFIGURED: 'unsupported',
  PREVIEW_TYPE_UNSUPPORTED: 'unsupported',
  PREVIEW_SOURCE_TOO_LARGE: 'tooLarge',
  PREVIEW_PASSWORD_PROTECTED: 'passwordProtected',
  PREVIEW_CONVERSION_FAILED: 'previewFailed',
  PREVIEW_CONVERTER_TIMEOUT: 'previewFailed',
  PREVIEW_CONVERTER_BUSY: 'converterBusy',
  PREVIEW_LIMIT_REACHED: 'limitReached',
  PREVIEW_CONVERTER_UNREACHABLE: 'converterBusy',
};

/** The preview door's code a rejection carries, on itself or on its `cause`. */
function previewCodeOf(err: unknown): string | undefined {
  for (const candidate of [err, (err as { cause?: unknown } | null)?.cause]) {
    const code = (candidate as { code?: unknown } | null | undefined)?.code;
    if (typeof code === 'string' && code.startsWith('PREVIEW_')) return code;
  }
  return undefined;
}

/** A rejection carrying a preview door code. */
class PreviewDoorAnswer extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Whether `url` is a stored file's own address on this origin (`…/storage/files/:id`). */
function isStoredFileAddress(url: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const parsed = new URL(url, window.location.href);
    return /\/storage\/files\/[^/]+$/.test(parsed.pathname) && !parsed.search && parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

/** A stored file's address, saying what it is asked for; any other URL as it is. */
function withPurpose(url: string, purpose: FileLinkPurpose): string {
  return isStoredFileAddress(url) ? `${url}?purpose=${purpose}` : url;
}

/**
 * The preview door's JSON route for a file: beside its stable storage endpoint
 * (`…/storage/files/:id` → `…/storage/files/:id/preview/url`), else from its id
 * on the default storage base. `undefined` when neither is known.
 */
function previewRouteOf(file: FilePreviewItem): string | undefined {
  return storageRouteOf(file, '/preview/url');
}

/** One of a stored file's JSON routes, as {@link previewRouteOf} finds it. */
function storageRouteOf(file: FilePreviewItem, door: '/url' | '/preview/url' | '/watermarked'): string | undefined {
  const url = file.url?.trim();
  if (url && isStoredFileAddress(url)) return `${url.replace(/\/+$/, '')}${door}`;
  if (file.id) return `/api/v1/storage/files/${encodeURIComponent(file.id)}${door}`;
  return undefined;
}

/** How long the door may take before the dialog says it is generating the preview. */
const GENERATING_AFTER_MS = 400;

type BodyState =
  | { status: 'loading' }
  | {
      status: 'ready';
      url: string;
      text?: string;
      rows?: string[][];
      truncated?: boolean;
      /** An Office copy cut to each sheet's first rows: the per-sheet limit. */
      sheetRows?: number;
    }
  /** Refused or failed: the message says which. */
  | { status: 'error'; message: string }
  /** The browser could not read the bytes in the page (cross-origin without CORS). */
  | { status: 'blocked' }
  | { status: 'tooLarge' }
  /** The preview door is converting an Office file, or is slow to answer. */
  | { status: 'generating' }
  /** The preview door answered a refusal instead of a PDF copy. */
  | { status: 'door'; refusal: PreviewDoorRefusal };

/** An error whose message is already the copy to show. */
class PreviewRefusal extends Error {}

/** What a file is remembered by: primitives, never the item object (ui/AGENTS.md #10). */
function fileKey(file: FilePreviewItem, index: number): string {
  return JSON.stringify([file.id ?? null, file.url ?? null, file.id || file.url ? null : index, file.name]);
}

function isSameOrigin(url: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Hook state for one dialog: resolves each file's URL once and remembers it,
 * so previous / next and the header's buttons never mint twice. Only the link
 * the view reads is remembered: a copy taken and a new tab ask for their own,
 * so that the server hears of each.
 */
function useResolver(
  resolveUrl: FilePreviewDialogProps['resolveUrl'],
  fetchImpl: typeof fetch,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  const cache = React.useRef(new Map<string, Promise<string>>());
  // Read through a ref, so the resolver is ONE function for the dialog's life:
  // the view's effect keys on it, and a caller's fresh closure each render
  // must not re-run a read (nor, after a refusal, re-ask in a loop).
  // Refreshed in an effect declared before the dialog's own read effect, so
  // that read always sees this render's values.
  const latest = React.useRef({ resolveUrl, fetchImpl, t });
  React.useEffect(() => {
    latest.current = { resolveUrl, fetchImpl, t };
  });
  return React.useCallback(
    (file: FilePreviewItem, index: number, purpose: FileLinkPurpose = 'view'): Promise<string> => {
      const { resolveUrl, fetchImpl, t } = latest.current;
      if (purpose !== 'view' && resolveUrl) return resolveUrl(file, index, purpose);
      const key = fileKey(file, index);
      // The file's own address, for another purpose than the view's.
      const forPurpose = (shown: Promise<string>): Promise<string> =>
        purpose === 'view' ? shown : shown.then(() => withPurpose(file.url!.trim(), purpose));
      const hit = cache.current.get(key);
      if (hit) return forPurpose(hit);
      const run = (async () => {
        if (resolveUrl) return resolveUrl(file, index, 'view');
        const url = file.url?.trim();
        if (!url) throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
        // The stable storage endpoint answers a refusal itself and a grant with
        // a redirect to the signed link: ask it without following, so the
        // answer is the download's answer and no byte moves twice.
        if (isSameOrigin(url)) {
          let res: Response | undefined;
          try {
            res = await fetchImpl(withPurpose(url, 'view'), { redirect: 'manual', credentials: 'same-origin' });
          } catch {
            res = undefined; // Unreadable here; the view itself will say so.
          }
          if (res) {
            if (res.status === 403 && (await isViewOnlyAnswer(res))) {
              throw Object.assign(new PreviewRefusal(t('fields.filePreview.denied')), { code: 'FILE_DOWNLOAD_NOT_PERMITTED' });
            }
            if (!res.bodyUsed) void res.body?.cancel().catch(() => undefined);
            if (res.status === 401 || res.status === 403) throw new PreviewRefusal(t('fields.filePreview.denied'));
            if (res.status >= 400) throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
          }
        }
        return withPurpose(url, 'view');
      })();
      cache.current.set(key, run);
      // A failed resolution is not remembered: the next try asks again.
      run.catch(() => cache.current.delete(key));
      return forPurpose(run);
    },
    [],
  );
}

/**
 * The preview door's answer for an Office file: a link is remembered, like
 * {@link useResolver}; "generating" is not, so the next ask goes out. A refusal by the door rejects with
 * its code; a refusal by the download gate rejects with the download's copy.
 */
function usePreviewResolver(
  resolvePreviewUrl: FilePreviewDialogProps['resolvePreviewUrl'],
  fetchImpl: typeof fetch,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  const cache = React.useRef(new Map<string, Promise<FilePreviewCopy | FilePreviewGenerating>>());
  const latest = React.useRef({ resolvePreviewUrl, fetchImpl, t });
  React.useEffect(() => {
    latest.current = { resolvePreviewUrl, fetchImpl, t };
  });
  return React.useCallback(
    (file: FilePreviewItem, index: number): Promise<FilePreviewCopy | FilePreviewGenerating> => {
      const { resolvePreviewUrl, fetchImpl, t } = latest.current;
      const key = fileKey(file, index);
      const hit = cache.current.get(key);
      if (hit) return hit;
      const run = (async (): Promise<FilePreviewCopy | FilePreviewGenerating> => {
        if (resolvePreviewUrl) {
          const answer = await resolvePreviewUrl(file, index);
          return typeof answer === 'string' ? { url: answer } : answer;
        }
        const route = previewRouteOf(file);
        if (!route) throw new PreviewDoorAnswer('PREVIEW_NOT_CONFIGURED');
        let res: Response;
        try {
          res = await fetchImpl(route, { credentials: 'same-origin' });
        } catch {
          throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
        }
        let body: { code?: string; error?: { code?: string }; data?: FilePreviewCopy | FilePreviewGenerating } | null = null;
        try {
          body = await res.json();
        } catch {
          /* not JSON */
        }
        if (res.ok) {
          const data = body?.data;
          if (data?.status === 'generating' || typeof data?.url === 'string') return data;
          throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
        }
        const code = body?.error?.code ?? body?.code;
        if (code?.startsWith('PREVIEW_')) throw new PreviewDoorAnswer(code);
        if (res.status === 401 || res.status === 403) throw new PreviewRefusal(t('fields.filePreview.denied'));
        // A server older than the preview door has no such route: its 404 is
        // not the file's, and the file is download only, as it was there.
        if (res.status === 404 && code !== 'FILE_NOT_FOUND') throw new PreviewDoorAnswer('PREVIEW_NOT_CONFIGURED');
        throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
      })();
      cache.current.set(key, run);
      // Neither a refusal nor "generating" is remembered: the next ask goes to the door.
      run.then(
        (answer) => {
          if (answer.status === 'generating') cache.current.delete(key);
        },
        () => cache.current.delete(key),
      );
      return run;
    },
    [],
  );
}

/** Read a text or CSV file's bytes through the resolved link. */
async function readTextBody(
  url: string,
  kind: 'text' | 'csv',
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  t: (key: string, params?: Record<string, unknown>) => string,
): Promise<BodyState> {
  let res: Response;
  try {
    res = await fetchImpl(url, { credentials: 'same-origin', signal });
  } catch (err) {
    if (signal.aborted) throw err;
    return { status: 'blocked' };
  }
  if (res.status === 401 || res.status === 403) return { status: 'error', message: t('fields.filePreview.denied') };
  if (!res.ok) return { status: 'error', message: t('fields.filePreview.loadFailed') };
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > TEXT_LIMIT_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    return { status: 'tooLarge' };
  }
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > TEXT_LIMIT_BYTES) return { status: 'tooLarge' };
  const text = decodeSpreadsheetText(buffer);
  if (kind === 'csv') {
    const rows = parseDelimited(text, ',');
    // The header row plus the first 1000 data rows.
    return { status: 'ready', url, rows: rows.slice(0, TEXT_ROW_LIMIT + 1), truncated: rows.length > TEXT_ROW_LIMIT + 1 };
  }
  const lines = text.split(/\r?\n/);
  return {
    status: 'ready',
    url,
    text: lines.slice(0, TEXT_ROW_LIMIT).join('\n'),
    truncated: lines.length > TEXT_ROW_LIMIT,
  };
}

/**
 * A shared preview dialog for files: previous / next across `files`, download,
 * open in a new tab, and one of the four views — or the "too large" or
 * "unsupported" state, both of which offer the download.
 */
export function FilePreviewDialog({
  files,
  index,
  open,
  onOpenChange,
  onIndexChange,
  resolveUrl,
  resolvePreviewUrl,
  onDownload,
  resolveWatermarkedCopy,
  fetchImpl,
  panel,
  fileControl,
  fileNotice,
  page = false,
}: FilePreviewDialogProps) {
  const { t: translate } = useObjectTranslation();
  const tr = React.useCallback(
    (key: string, params?: Record<string, unknown>) =>
      (translate as (k: string, p?: Record<string, unknown>) => string)(key, { defaultValue: DEFAULT_COPY[key], ...params }),
    [translate],
  );
  const t = tr;
  const isMobile = useIsMobile();
  const doFetch = fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const resolve = useResolver(resolveUrl, doFetch, tr);
  const resolvePreview = usePreviewResolver(resolvePreviewUrl, doFetch, tr);
  const count = files.length;
  const file = files[index];
  // Once the door says this deployment converts nothing, the next Office file
  // draws the unsupported state at once, without asking again.
  const [doorAbsent, setDoorAbsent] = React.useState(false);
  // Whether this person may download each file asked about so far, by key.
  const { fileDownloadsRestricted, watermarkedCopiesOffered } = usePermissions();
  const restricted = fileDownloadsRestricted === true;
  const host = React.useContext(FilePreviewHostContext);
  const key = file ? fileKey(file, index) : '';
  const [viewOnly, setViewOnly] = React.useState<Record<string, boolean>>({});
  const settleAccess = React.useCallback((of: string, value: boolean) => {
    setViewOnly((prev) => (prev[of] === value ? prev : { ...prev, [of]: value }));
  }, []);
  const access = viewOnly[key] ? 'view' : restricted && viewOnly[key] === undefined ? 'checking' : 'full';
  const classified: PreviewKind = !file ? 'unsupported' : access === 'view' ? viewOnlyKind(file) : filePreviewKind(file);
  const kind: PreviewKind = classified === 'office' && doorAbsent ? 'unsupported' : classified;
  const tooLargeByDeclaration = !!file && typeof file.size === 'number' && file.size > limitFor(kind);
  const needsBody = open && !!file && access !== 'checking' && kind !== 'unsupported' && !tooLargeByDeclaration;
  // Bumped by a retry: the door is asked again.
  const [attempt, setAttempt] = React.useState(0);

  // Each answer carries the key of the file it is about, so a file never
  // draws the previous file's answer while its own is on the way.
  const [answer, setAnswer] = React.useState<{ key: string; state: BodyState; url?: string }>({
    key: '',
    state: { status: 'loading' },
  });
  const state: BodyState = answer.key === key ? answer.state : { status: 'loading' };
  const resolvedUrl = answer.key === key ? answer.url : undefined;
  const setState = React.useCallback(
    (next: BodyState, url?: string) => setAnswer((prev) => ({ key, state: next, url: url ?? (prev.key === key ? prev.url : undefined) })),
    [key],
  );

  // Where downloads are restricted, the download door says which this file is.
  // Any other failure is an error, never a yes: the preview door serves an
  // Office file to everyone, so a read after it would not say no.
  const checking = open && access === 'checking';
  React.useEffect(() => {
    if (!checking || !file) return;
    let live = true;
    setState({ status: 'loading' });
    (async () => {
      try {
        let refused = false;
        const route = resolveUrl ? undefined : storageRouteOf(file, '/url');
        if (resolveUrl) {
          await resolve(file, index);
        } else if (route) {
          const res = await doFetch(`${route}?purpose=view`, { credentials: 'same-origin' });
          refused = await isViewOnlyAnswer(res);
          if (!refused && !res.ok) {
            throw new PreviewRefusal(tr(res.status === 401 || res.status === 403 ? 'fields.filePreview.denied' : 'fields.filePreview.loadFailed'));
          }
        }
        if (live) settleAccess(key, refused);
      } catch (err) {
        if (!live) return;
        if (isViewOnlyRefusal(err)) settleAccess(key, true);
        else setState({ status: 'error', message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed') });
      }
    })();
    return () => {
      live = false;
    };
    // Keyed on the file's primitives, as the read below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checking, key, attempt, resolve, setState, settleAccess]);

  React.useEffect(() => {
    if (!needsBody || !file) return;
    const controller = new AbortController();
    let live = true;
    // A person who may not download reads every file through the preview door.
    if (kind === 'office' || access === 'view') {
      const slow = setTimeout(() => {
        if (live) setState({ status: 'generating' });
      }, GENERATING_AFTER_MS);
      let nextAsk: ReturnType<typeof setTimeout> | undefined;
      const askedAt = Date.now();
      const ask = async () => {
        try {
          const answer = await resolvePreview(file, index);
          if (!live) return;
          if (answer.status !== 'generating' && (kind === 'text' || kind === 'csv')) {
            const next = await readTextBody(answer.url, kind, doFetch, controller.signal, tr);
            if (live) setState(next);
            return;
          }
          if (answer.status !== 'generating') {
            // The PDF copy's link is the view's own, never the download's:
            // the remembered URL stays the original file's.
            setState({ status: 'ready', url: answer.url, sheetRows: answer.truncation?.maxSheetRows });
            return;
          }
          const left = answer.giveUpAfterSeconds * 1000 - (Date.now() - askedAt);
          if (left > 0) {
            setState({ status: 'generating' });
            // The last ask falls on the ceiling itself, never past it.
            nextAsk = setTimeout(() => void ask(), Math.min(answer.retryAfterSeconds * 1000, left));
          } else {
            setState({ status: 'door', refusal: 'converterBusy' });
          }
        } catch (err) {
          if (!live) return;
          const code = previewCodeOf(err);
          if (code === 'PREVIEW_NOT_CONFIGURED') setDoorAbsent(true);
          if (code) {
            setState({ status: 'door', refusal: PREVIEW_DOOR_CODES[code] ?? 'previewFailed' });
          } else {
            setState({ status: 'error', message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed') });
          }
        } finally {
          clearTimeout(slow);
        }
      };
      void ask();
      return () => {
        live = false;
        controller.abort();
        clearTimeout(slow);
        clearTimeout(nextAsk);
      };
    }
    (async () => {
      let url: string;
      try {
        url = await resolve(file, index);
      } catch (err) {
        if (!live) return;
        // Restricted since this page read its permissions: view it instead.
        if (isViewOnlyRefusal(err)) {
          settleAccess(key, true);
          return;
        }
        const message = err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed');
        setState({ status: 'error', message });
        return;
      }
      if (!live) return;
      if (kind === 'text' || kind === 'csv') {
        try {
          const next = await readTextBody(url, kind, doFetch, controller.signal, tr);
          if (live) setState(next, url);
        } catch {
          if (live) setState({ status: 'error', message: tr('fields.filePreview.loadFailed') }, url);
        }
        return;
      }
      setState({ status: 'ready', url }, url);
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // Keyed on the file's primitives (`key`), never on the item object (ui/AGENTS.md #10);
    // `doFetch` and `tr` are read through the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsBody, key, kind, access, resolve, resolvePreview, setState, settleAccess, attempt]);

  // The link our own PDF view could not draw: that file goes to the browser's.
  const [undrawable, setUndrawable] = React.useState<string | null>(null);
  const pdfDocument = React.useRef<PDFDocumentProxy | null>(null);
  const [printable, setPrintable] = React.useState(false);
  const holdDocument = React.useCallback((pdf: PDFDocumentProxy | null) => {
    pdfDocument.current = pdf;
    setPrintable(pdf !== null);
  }, []);
  const [printState, setPrintState] = React.useState<'idle' | 'busy' | 'failed'>('idle');
  React.useEffect(() => setPrintState('idle'), [key]);
  const print = React.useCallback(async () => {
    const pdf = pdfDocument.current;
    if (!pdf) return;
    setPrintState('busy');
    try {
      await printPdf(pdf, () => pdfDocument.current !== pdf);
      if (pdfDocument.current === pdf) setPrintState('idle');
    } catch {
      // A file closed while its pages were being drawn is not a failed print.
      if (pdfDocument.current === pdf) setPrintState('failed');
    }
  }, []);

  const go = React.useCallback(
    (delta: number) => {
      if (count <= 1) return;
      onIndexChange?.((index + delta + count) % count);
    },
    [count, index, onIndexChange],
  );

  // An Office file whose PDF copy is ready opens that copy; any other file,
  // and an Office file without a copy, opens the original.
  const previewCopyUrl = kind === 'office' && state.status === 'ready' ? state.url : undefined;
  const pageHref = file && !page ? host?.pageHref(file) : undefined;
  const ownPage = access === 'view' || host?.marked ? pageHref : undefined;
  const openInNewTab = React.useCallback(async () => {
    if (!file) return;
    if (ownPage) {
      window.open(ownPage, '_blank', 'noopener,noreferrer');
      return;
    }
    if (previewCopyUrl) {
      // Synchronously, inside the click: a phone's browser lets a new tab
      // open only from the gesture itself.
      window.open(previewCopyUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      // A type the tab shows opens the link at hand, inside the click. The tab
      // saves any other, so the server is asked and records the copy.
      const url = resolvedUrl && browserShows(file) ? resolvedUrl : await resolve(file, index, 'open');
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (isViewOnlyRefusal(err)) {
        settleAccess(key, true);
        return;
      }
      setState({
        status: 'error',
        message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed'),
      });
    }
  }, [file, index, key, ownPage, previewCopyUrl, resolvedUrl, resolve, setState, settleAccess, tr]);

  const download = React.useCallback(async () => {
    if (!file) return;
    if (onDownload) {
      onDownload(file, index);
      return;
    }
    try {
      const url = await resolve(file, index, 'download');
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      if (isViewOnlyRefusal(err)) {
        settleAccess(key, true);
        return;
      }
      setState({
        status: 'error',
        message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed'),
      });
    }
  }, [file, index, key, onDownload, resolve, setState, settleAccess, tr]);

  // The watermarked copy (objectstack#46319): one at a time, for the file it was
  // asked for. Its answer never takes the place of the view.
  const watermarkedRoute = file && watermarkedCopiesOffered === true ? storageRouteOf(file, '/watermarked') : undefined;
  const offersWatermarked = access !== 'checking' && (!!watermarkedRoute || (watermarkedCopiesOffered === true && !!resolveWatermarkedCopy));
  const [marking, setMarking] = React.useState<{ key: string; busy?: boolean; refusal?: string; notes?: string[] } | null>(null);
  const markingRun = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    if (!open) return;
    return () => {
      markingRun.current?.abort();
      markingRun.current = null;
      setMarking(null);
    };
  }, [open]);
  const downloadWatermarked = React.useCallback(async () => {
    if (!file || markingRun.current) return;
    const run = new AbortController();
    markingRun.current = run;
    setMarking({ key, busy: true });
    try {
      const copy = await (resolveWatermarkedCopy
        ? resolveWatermarkedCopy(file, run.signal)
        : fetchWatermarkedCopy(watermarkedRoute!, doFetch, run.signal));
      if (run.signal.aborted) return;
      await saveWatermarkedCopy(copy, file.name);
      const { pages, sheetRows } = copy.incomplete ?? {};
      const notes = [
        pages ? tr('fields.filePreview.watermarkedPages', { limit: pages }) : '',
        sheetRows ? tr('fields.filePreview.watermarkedSheets', { limit: sheetRows }) : '',
      ].filter(Boolean);
      if (!run.signal.aborted) setMarking(notes.length > 0 ? { key, notes } : null);
    } catch (err) {
      if (run.signal.aborted) return;
      setMarking({ key, refusal: (err instanceof Error && err.message) || tr('fields.filePreview.watermarkedFailed') });
    } finally {
      if (markingRun.current === run) markingRun.current = null;
    }
    // Keyed on the file's primitives; `doFetch` is read through the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, watermarkedRoute, resolveWatermarkedCopy, tr]);
  const markingNow = marking?.busy === true;
  const markingSays = marking?.key === key ? marking : null;

  const retry = React.useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, [setState]);

  const panelButton = React.useRef<HTMLButtonElement>(null);
  const setPanelOpen = panel?.onOpenChange;
  const closePanel = React.useCallback(() => {
    setPanelOpen?.(false);
    panelButton.current?.focus({ preventScroll: true });
  }, [setPanelOpen]);

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      // Stopped too: a grid row behind a portal still hears React's bubble.
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        // The next file is on the left in a right-to-left page, as its button is.
        const rightToLeft = getComputedStyle(e.currentTarget).direction === 'rtl';
        go((e.key === 'ArrowRight') !== rightToLeft ? 1 : -1);
      }
    },
    [go],
  );

  if (!file) return null;

  const notice = (icon: React.ReactNode, message: string, slot: string, extra?: React.ReactNode) => (
    <div
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
      data-preview-state={slot}
      role={slot === 'error' ? 'alert' : undefined}
    >
      {icon}
      <p className="max-w-sm">{message}</p>
      {extra}
    </div>
  );
  const downloadButton = (
    <Button type="button" size="sm" onClick={() => void download()}>
      <Download className="me-2 size-4" aria-hidden="true" />
      {t('fields.filePreview.download')}
    </Button>
  );
  const newTabButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => void openInNewTab()}>
      <ExternalLink className="me-2 size-4" aria-hidden="true" />
      {t('fields.filePreview.openInNewTab')}
    </Button>
  );

  // A workbook converted from a cut copy says so, beside the view.
  const sheetRowsNote = (limit: number | undefined) =>
    limit ? (
      <p className="text-xs text-muted-foreground" data-preview-truncation="sheets">
        {t(access === 'view' ? 'fields.filePreview.viewOnlySheets' : 'fields.filePreview.truncatedSheets', { limit })}
      </p>
    ) : null;

  const retryButton = (
    <Button type="button" size="sm" variant="outline" onClick={retry}>
      <RotateCw className="me-2 size-4" aria-hidden="true" />
      {t('fields.filePreview.retry')}
    </Button>
  );
  const doorRefusal = state.status === 'door' ? state.refusal : undefined;
  // What a person who may not download reads where the others are sent to the file itself.
  const outOfReach =
    kind === 'unsupported' ||
    tooLargeByDeclaration ||
    state.status === 'tooLarge' ||
    state.status === 'blocked' ||
    (state.status === 'door' && state.refusal !== 'converterBusy' && state.refusal !== 'limitReached') ||
    ((kind === 'pdf' || kind === 'office') && state.status === 'ready' && undrawable === state.url);
  // A file only this page cannot draw may still have a watermarked copy.
  const copyMayExist =
    offersWatermarked &&
    (kind === 'pdf' || kind === 'image' || kind === 'office') &&
    (tooLargeByDeclaration || state.status === 'blocked' || state.status === 'ready');
  let body: React.ReactNode;
  if (access === 'checking' && state.status === 'error') {
    // Nobody said yes: no state below may offer the file.
    body = notice(<AlertTriangle className="size-10" aria-hidden="true" />, state.message, 'error', retryButton);
  } else if (access === 'checking') {
    body = notice(<Loader2 className="size-6 animate-spin" aria-hidden="true" />, t('fields.filePreview.loading'), 'loading');
  } else if (access === 'view' && outOfReach) {
    body = notice(
      <Lock className="size-10" aria-hidden="true" />,
      t(copyMayExist ? 'fields.filePreview.viewOnlyTryWatermarked' : 'fields.filePreview.viewOnlyCannotShow'),
      'view-only',
    );
  } else if (kind === 'unsupported' || doorRefusal === 'unsupported') {
    body = notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.unsupported'), 'unsupported', downloadButton);
  } else if (tooLargeByDeclaration || state.status === 'tooLarge' || doorRefusal === 'tooLarge') {
    body = notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.tooLarge'), 'too-large', downloadButton);
  } else if (state.status === 'loading') {
    body = notice(<Loader2 className="size-6 animate-spin" aria-hidden="true" />, t('fields.filePreview.loading'), 'loading');
  } else if (state.status === 'generating') {
    body = notice(<Loader2 className="size-6 animate-spin" aria-hidden="true" />, t('fields.filePreview.generating'), 'generating');
  } else if (doorRefusal === 'passwordProtected') {
    body = notice(<Lock className="size-10" aria-hidden="true" />, t('fields.filePreview.passwordProtected'), 'password-protected', downloadButton);
  } else if (doorRefusal === 'limitReached') {
    body = notice(
      <FileX className="size-10" aria-hidden="true" />,
      t(access === 'view' ? 'fields.filePreview.viewOnlyLimitReached' : 'fields.filePreview.limitReached'),
      'limit-reached',
      access === 'view' ? null : downloadButton,
    );
  } else if (doorRefusal === 'converterBusy') {
    body = notice(
      <AlertTriangle className="size-10" aria-hidden="true" />,
      t(access === 'view' ? 'fields.filePreview.viewOnlyBusy' : 'fields.filePreview.converterBusy'),
      'converter-busy',
      <div className="flex flex-wrap justify-center gap-2">
        {retryButton}
        {access === 'view' ? null : downloadButton}
      </div>,
    );
  } else if (state.status === 'door') {
    body = notice(<AlertTriangle className="size-10" aria-hidden="true" />, t('fields.filePreview.previewFailed'), 'preview-failed', downloadButton);
  } else if (state.status === 'error') {
    body = notice(<AlertTriangle className="size-10" aria-hidden="true" />, state.message, 'error');
  } else if (state.status === 'blocked') {
    body = notice(<ExternalLink className="size-10" aria-hidden="true" />, t('fields.filePreview.blocked'), 'blocked', newTabButton);
  } else if (kind === 'image') {
    body = (
      <div className="flex h-full items-center justify-center p-4 sm:p-6" data-preview-state="image">
        <LightboxImageView
          url={state.url}
          name={file.name}
          index={index}
          className="max-h-full max-w-full rounded-md object-contain"
          onError={() => setState({ status: 'error', message: tr('fields.filePreview.loadFailed') })}
        />
      </div>
    );
  } else if (kind === 'media') {
    const failed = () => setState({ status: 'door', refusal: 'previewFailed' });
    const player = { src: state.url, controls: true, controlsList: 'nodownload', 'aria-label': file.name, onError: failed };
    body = (
      <div className="flex h-full items-center justify-center p-4 sm:p-6" data-preview-state="media">
        {essenceOf(file.mimeType).startsWith('audio/') ? (
          <audio {...player} className="w-full max-w-xl" />
        ) : (
          <video {...player} disablePictureInPicture playsInline className="max-h-full max-w-full rounded-md" />
        )}
      </div>
    );
  } else if ((kind === 'pdf' || kind === 'office') && undrawable !== state.url) {
    const pdfUrl = state.url;
    body = (
      <div className="flex h-full flex-col" data-preview-state={kind}>
        {state.sheetRows ? <div className="border-b bg-background px-4 py-2">{sheetRowsNote(state.sheetRows)}</div> : null}
        <div className="min-h-0 flex-1">
          <PdfView
            key={pdfUrl}
            url={pdfUrl}
            name={file.name}
            compact={isMobile}
            t={t}
            onUnavailable={() => setUndrawable(pdfUrl)}
            onDocument={holdDocument}
          />
        </div>
      </div>
    );
  } else if ((kind === 'pdf' || kind === 'office') && isMobile) {
    // A phone's browser draws no PDF in a frame: the new tab hands it over.
    body = notice(
      <ExternalLink className="size-10" aria-hidden="true" />,
      t('fields.filePreview.pdfOutside'),
      'pdf-outside',
      <>
        {sheetRowsNote(state.sheetRows)}
        {newTabButton}
      </>,
    );
  } else if (kind === 'pdf' || kind === 'office') {
    const frame = (
      <iframe
        src={state.url}
        title={file.name}
        className="size-full border-0"
        data-preview-state={kind === 'office' ? 'office' : 'pdf'}
      />
    );
    body = state.sheetRows ? (
      <div className="flex h-full flex-col gap-2">
        {sheetRowsNote(state.sheetRows)}
        <div className="min-h-0 flex-1">{frame}</div>
      </div>
    ) : (
      frame
    );
  } else if (kind === 'csv') {
    const [header = [], ...rest] = state.rows ?? [];
    body = (
      <div className="flex h-full flex-col gap-2 p-4" data-preview-state="csv">
        {state.truncated && (
          <p className="text-xs text-muted-foreground">{t('fields.filePreview.truncatedRows', { limit: TEXT_ROW_LIMIT })}</p>
        )}
        {header.length === 0 ? (
          notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.empty'), 'empty')
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-background">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  {header.map((cell, i) => (
                    <th key={i} className="whitespace-nowrap border-b px-2 py-1 text-start font-medium">
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rest.map((row, r) => (
                  <tr key={r} className="even:bg-muted/40">
                    {row.map((cell, c) => (
                      <td key={c} className="whitespace-nowrap border-b px-2 py-1 align-top">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className="flex h-full flex-col gap-2 p-4" data-preview-state="text">
        {state.truncated && (
          <p className="text-xs text-muted-foreground">{t('fields.filePreview.truncatedLines', { limit: TEXT_ROW_LIMIT })}</p>
        )}
        {state.text ? (
          <pre dir="auto" className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-background p-4 font-mono text-xs">
            {state.text}
          </pre>
        ) : (
          notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.empty'), 'empty')
        )}
      </div>
    );
  }

  const iconButton = 'size-11 shrink-0 sm:size-8';
  const headerButton = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
    <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={onClick} aria-label={label} title={label} disabled={disabled}>
      {icon}
    </Button>
  );
  const panelToggle = panel && (
    <Button
      ref={panelButton}
      type="button"
      variant="ghost"
      className={cn('h-11 min-w-11 shrink-0 gap-1 px-2 text-xs tabular-nums sm:h-8 sm:min-w-8', panel.open && 'bg-accent text-accent-foreground')}
      onClick={() => panel.onOpenChange(!panel.open)}
      aria-label={panel.count ? `${panel.label} (${panel.count})` : panel.label}
      title={panel.label}
      aria-pressed={panel.open}
      data-preview-panel-toggle=""
    >
      {panel.icon}
      {panel.count ? <span aria-hidden="true">{panel.count}</span> : null}
    </Button>
  );
  const divider = <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />;
  const counter = (
    <span className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">
      {t('fields.image.counter', { current: index + 1, total: count })}
    </span>
  );
  const previous = headerButton(t('fields.filePreview.previous'), <ChevronLeft className="size-4" aria-hidden="true" />, () => go(-1));
  const next = headerButton(t('fields.filePreview.next'), <ChevronRight className="size-4" aria-hidden="true" />, () => go(1));
  const about = [sizeText(file.size), file.detail].filter(Boolean).join(' · ');
  const downloadIcon =
    access === 'full' &&
    headerButton(
      t(offersWatermarked ? 'fields.filePreview.downloadOriginal' : 'fields.filePreview.download'),
      <Download className="size-4" aria-hidden="true" />,
      () => void download(),
    );
  // The only download of a person who may not have the original says its name on
  // a computer; beside the original's it is an icon, as everywhere on a phone.
  const watermarkedLabel = t(markingNow ? 'fields.filePreview.watermarking' : 'fields.filePreview.downloadWatermarked');
  const WatermarkedMark = markingNow ? Loader2 : access === 'full' ? Droplet : Download;
  const watermarkedButton = offersWatermarked && (
    <Button
      type="button"
      variant="ghost"
      className={isMobile || (access === 'full' && !markingNow) ? cn(iconButton, 'px-0') : 'h-8 shrink-0 gap-1.5 px-2 text-xs'}
      onClick={() => void downloadWatermarked()}
      aria-label={watermarkedLabel}
      title={watermarkedLabel}
      disabled={markingNow}
      data-preview-watermarked=""
    >
      <WatermarkedMark className={cn('size-4', markingNow && 'animate-spin')} aria-hidden="true" />
      {!isMobile && (access !== 'full' || markingNow) && <span>{watermarkedLabel}</span>}
    </Button>
  );
  const offersNewTab = !page && (access === 'full' || !!ownPage);
  const showsPdf = kind === 'pdf' || kind === 'office';
  // React events bubble out of a portal along the React TREE: a click in the
  // dialog would otherwise reach the grid row or card that opened it.
  const keepInside = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MobileDialogContent
        // Nearly the whole window, with a margin that keeps the page behind in
        // sight. The close button is the shared one, lined up with the header.
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0 sm:p-0',
          page
            ? 'sm:h-dvh sm:max-h-dvh sm:max-w-full sm:rounded-none sm:border-0 focus-visible:outline-none'
            : 'sm:h-[94vh] sm:max-h-[94vh] sm:max-w-[96vw] [&>button:last-child]:end-1.5 [&>button:last-child]:top-1.5 sm:[&>button:last-child]:end-4 sm:[&>button:last-child]:top-3.5',
        )}
        showCloseButton={!page}
        onKeyDown={handleKeyDown}
        // Escape closes one thing at a time: the PDF view's find, then the side
        // panel, then the dialog. The find and the panel take an Escape pressed
        // inside them themselves.
        onEscapeKeyDown={(e) => {
          const from = e.target instanceof Element ? e.target : null;
          if (from?.closest('[data-testid="pdf-find"], [data-preview-panel]')) e.preventDefault();
          else if (panel?.open) {
            e.preventDefault();
            closePanel();
          } else if (page) e.preventDefault();
        }}
        onClick={keepInside}
        onDoubleClick={keepInside}
        onPointerDown={keepInside}
        onMouseDown={keepInside}
        data-testid="file-preview-dialog"
      >
        <header className={cn('flex h-14 shrink-0 items-center gap-1 border-b ps-3 sm:h-11', page ? 'pe-3' : 'pe-13')}>
          <FileBadge name={file.name} mimeType={file.mimeType} />
          {/* One line on a computer; two on a phone, where one has no room for both. */}
          <div className={cn('min-w-0 px-2 sm:flex sm:items-baseline sm:gap-2', !(fileControl && !isMobile) && 'flex-1')}>
            <DialogTitle className="truncate text-sm font-semibold leading-5 sm:min-w-0" title={file.name}>
              {file.name || t('fields.filePreview.title')}
            </DialogTitle>
            {about && <p className="truncate text-xs text-muted-foreground sm:min-w-0 sm:shrink-[99]" title={about}>{about}</p>}
          </div>
          {fileControl && (
            // The control's arrow keys are its own, in a menu it opened too. It
            // keeps its width: a long name is cut, and never pushes it over the buttons.
            <div
              className={isMobile ? 'shrink-0' : 'flex-1'}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
              }}
            >
              {fileControl}
            </div>
          )}
          {!isMobile && count > 1 && (
            <>
              {previous}
              {counter}
              {next}
              {divider}
            </>
          )}
          {!isMobile && panelToggle}
          {!isMobile && downloadIcon}
          {!isMobile && watermarkedButton}
          {!isMobile &&
            access === 'full' &&
            showsPdf &&
            printable &&
            headerButton(
              t(printState === 'busy' ? 'fields.filePreview.printing' : 'fields.filePreview.print'),
              printState === 'busy' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Printer className="size-4" aria-hidden="true" />,
              () => void print(),
              printState === 'busy',
            )}
          {offersNewTab && headerButton(t('fields.filePreview.openInNewTab'), <ExternalLink className="size-4" aria-hidden="true" />, () => void openInNewTab())}
        </header>
        <DialogDescription className="sr-only">{t('fields.filePreview.title')}</DialogDescription>
        {printState === 'failed' && (
          <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
            {t('fields.filePreview.printFailed')}
          </p>
        )}
        <div className="flex min-h-0 flex-1">
          <div
            className="relative flex min-w-0 flex-1 flex-col bg-muted"
            // No print and no "save as" for a person who may not download: the
            // print stylesheet takes a marked element off paper.
            {...(access === 'view' ? { 'data-print-hide': '', onContextMenu: (e: React.MouseEvent) => e.preventDefault() } : {})}
          >
            {fileNotice}
            {markingSays && (markingSays.refusal || markingSays.notes) && (
              <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3">
                <div
                  role={markingSays.refusal ? 'alert' : 'status'}
                  className={cn(
                    'pointer-events-auto flex max-w-xl items-start gap-2 rounded-lg border bg-background py-2 pe-1.5 ps-3 text-sm shadow-lg',
                    markingSays.refusal && 'border-destructive/40 text-destructive',
                  )}
                  data-preview-watermarked-says={markingSays.refusal ? 'refusal' : 'incomplete'}
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <p className="min-w-0 flex-1">{markingSays.refusal ?? markingSays.notes!.join(' ')}</p>
                  <button
                    type="button"
                    className="shrink-0 rounded-sm p-0.5 opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={t('fields.filePreview.dismiss')}
                    onClick={() => setMarking(null)}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
            <div className="min-h-0 flex-1">{body}</div>
          </div>
          {panel?.open && (
            <div
              className={isMobile ? 'absolute inset-0 z-10 bg-background' : 'w-[380px] max-w-[50%] shrink-0 border-s bg-background'}
              onKeyDown={(e) => {
                // The panel's keys are its own: an arrow in its text field, or in
                // a menu it opened, never moves to another file.
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
                // An Escape the panel's content did not take closes the panel.
                if (e.key === 'Escape' && e.currentTarget.contains(e.target as Node)) closePanel();
              }}
              data-preview-panel=""
            >
              {panel.render(closePanel, isMobile)}
            </div>
          )}
        </div>
        {isMobile && (
          <div className="flex h-14 shrink-0 items-center justify-around border-t">
            {count > 1 && previous}
            {count > 1 && counter}
            {panelToggle}
            {downloadIcon}
            {watermarkedButton}
            {count > 1 && next}
          </div>
        )}
      </MobileDialogContent>
    </Dialog>
  );
}
