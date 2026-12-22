/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The console's in-page file preview: one dialog for a record's attachments
 * and for a file field's value (decision objectstack#34781, option A).
 *
 * Four views and nothing else, with no new dependency:
 *   - image (PNG, JPEG, GIF, WebP, and SVG): the lightbox's own `img` element.
 *     ⛔ An SVG is never inlined: an `img` element runs no script.
 *   - PDF: an `iframe` on the browser's own viewer. On a phone the dialog
 *     offers the new tab instead, which hands the file to the system viewer.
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
 *     existed. While the door converts, the dialog says it is generating the
 *     preview; a source past the door's cap, a password-protected document, a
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
 */

import * as React from 'react';
import {
  Button,
  cn,
  Dialog,
  DialogDescription,
  DialogTitle,
  MobileDialogContent,
  useIsMobile,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { AlertTriangle, ChevronLeft, ChevronRight, Download, ExternalLink, FileX, Loader2, Lock, RotateCw } from 'lucide-react';
import { LightboxImageView } from './ImageLightbox.js';
import { decodeSpreadsheetText, parseDelimited } from './delimitedText.js';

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
   */
  resolveUrl?: (file: FilePreviewItem, index: number) => Promise<string>;
  /**
   * The link of an Office file's PDF copy, minted by the storage preview door
   * (`GET …/files/:fileId/preview/url`) after the same check as the download.
   * A rejection whose `code` (or `cause.code`) is a `PREVIEW_*` code draws
   * that code's state; any other rejection is the refusal, its `message`
   * shown as it is, so pass the copy the download would have shown.
   * Default: the door's redirecting route (`…/files/:fileId/preview`) beside
   * the file's stable storage endpoint, probed without following the redirect.
   * A host that reads the door's JSON answer may return `{ url, truncation }`
   * as it came: a copy of a workbook cut to its first rows then says so above
   * the view.
   */
  resolvePreviewUrl?: (file: FilePreviewItem, index: number) => Promise<string | FilePreviewCopy>;
  /** The download. Default: a link to the resolved URL with `download` set. */
  onDownload?: (file: FilePreviewItem, index: number) => void;
  /** The fetch used to read text and CSV, and to probe the default URL. */
  fetchImpl?: typeof fetch;
}

/**
 * The PDF copy the preview door answers (`GET …/files/:fileId/preview/url`).
 * `truncation` is there when the door converted a cut copy of a workbook:
 * each sheet holds at most `maxSheetRows` rows, the workbook `maxWorkbookRows`.
 */
export interface FilePreviewCopy {
  url: string;
  truncation?: { maxSheetRows: number; maxWorkbookRows: number };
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
  'fields.filePreview.retry': 'Try again',
  'fields.image.counter': '{{current}} / {{total}}',
};

type PreviewKind = 'image' | 'pdf' | 'text' | 'csv' | 'office' | 'unsupported';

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

function limitFor(kind: PreviewKind): number {
  // An Office file's cap is the preview door's, configured on the server.
  if (kind === 'office') return Number.POSITIVE_INFINITY;
  return kind === 'text' || kind === 'csv' ? TEXT_LIMIT_BYTES : MEDIA_LIMIT_BYTES;
}

/** What the preview door said instead of a PDF copy, as the state it draws. */
type PreviewDoorRefusal = 'unsupported' | 'tooLarge' | 'passwordProtected' | 'previewFailed' | 'converterBusy';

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

/**
 * The preview door's redirecting route for a file: beside its stable storage
 * endpoint (`…/storage/files/:id` → `…/storage/files/:id/preview`), else from
 * its id on the default storage base. `undefined` when neither is known.
 */
function previewRouteOf(file: FilePreviewItem): string | undefined {
  const url = file.url?.trim();
  if (url && typeof window !== 'undefined') {
    try {
      const parsed = new URL(url, window.location.href);
      if (/\/storage\/files\/[^/]+$/.test(parsed.pathname) && !parsed.search && parsed.origin === window.location.origin) {
        return `${url.replace(/\/+$/, '')}/preview`;
      }
    } catch {
      /* not a URL */
    }
  }
  if (file.id) return `/api/v1/storage/files/${encodeURIComponent(file.id)}/preview`;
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
  /** The preview door is converting an Office file. */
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
 * so previous / next and the header's buttons never mint twice.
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
    (file: FilePreviewItem, index: number): Promise<string> => {
      const { resolveUrl, fetchImpl, t } = latest.current;
      const key = fileKey(file, index);
      const hit = cache.current.get(key);
      if (hit) return hit;
      const run = (async () => {
        if (resolveUrl) return resolveUrl(file, index);
        const url = file.url?.trim();
        if (!url) throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
        // The stable storage endpoint answers a refusal itself and a grant with
        // a redirect to the signed link: ask it without following, so the
        // answer is the download's answer and no byte moves twice.
        if (isSameOrigin(url)) {
          let res: Response | undefined;
          try {
            res = await fetchImpl(url, { redirect: 'manual', credentials: 'same-origin' });
          } catch {
            res = undefined; // Unreadable here; the view itself will say so.
          }
          if (res) {
            void res.body?.cancel().catch(() => undefined);
            if (res.status === 401 || res.status === 403) throw new PreviewRefusal(t('fields.filePreview.denied'));
            if (res.status >= 400) throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
          }
        }
        return url;
      })();
      cache.current.set(key, run);
      // A failed resolution is not remembered: the next try asks again.
      run.catch(() => cache.current.delete(key));
      return run;
    },
    [],
  );
}

/**
 * The preview door's link for an Office file, asked once per file and
 * remembered, like {@link useResolver}. A refusal by the door rejects with
 * its code; a refusal by the download gate rejects with the download's copy.
 */
function usePreviewResolver(
  resolvePreviewUrl: FilePreviewDialogProps['resolvePreviewUrl'],
  fetchImpl: typeof fetch,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  const cache = React.useRef(new Map<string, Promise<FilePreviewCopy>>());
  const latest = React.useRef({ resolvePreviewUrl, fetchImpl, t });
  React.useEffect(() => {
    latest.current = { resolvePreviewUrl, fetchImpl, t };
  });
  return React.useCallback(
    (file: FilePreviewItem, index: number): Promise<FilePreviewCopy> => {
      const { resolvePreviewUrl, fetchImpl, t } = latest.current;
      const key = fileKey(file, index);
      const hit = cache.current.get(key);
      if (hit) return hit;
      const run = (async (): Promise<FilePreviewCopy> => {
        if (resolvePreviewUrl) {
          const answer = await resolvePreviewUrl(file, index);
          return typeof answer === 'string' ? { url: answer } : answer;
        }
        const route = previewRouteOf(file);
        if (!route) throw new PreviewDoorAnswer('PREVIEW_NOT_CONFIGURED');
        let res: Response;
        try {
          // Not followed: a grant is the redirect to the PDF copy's signed
          // link, and the frame (or the phone's new tab) follows it itself.
          res = await fetchImpl(route, { redirect: 'manual', credentials: 'same-origin' });
        } catch {
          throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
        }
        if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) || res.ok) {
          void res.body?.cancel().catch(() => undefined);
          return { url: route };
        }
        let code: string | undefined;
        try {
          const body = (await res.json()) as { code?: string; error?: { code?: string } } | null;
          code = body?.error?.code ?? body?.code;
        } catch {
          /* not JSON */
        }
        if (code?.startsWith('PREVIEW_')) throw new PreviewDoorAnswer(code);
        if (res.status === 401 || res.status === 403) throw new PreviewRefusal(t('fields.filePreview.denied'));
        // A server older than the preview door has no such route: its 404 is
        // not the file's, and the file is download only, as it was there.
        if (res.status === 404 && code !== 'FILE_NOT_FOUND') throw new PreviewDoorAnswer('PREVIEW_NOT_CONFIGURED');
        throw new PreviewRefusal(t('fields.filePreview.loadFailed'));
      })();
      cache.current.set(key, run);
      // A refusal is not remembered: a retry asks the door again.
      run.catch(() => cache.current.delete(key));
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
  fetchImpl,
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
  const classified: PreviewKind = file ? filePreviewKind(file) : 'unsupported';
  const kind: PreviewKind = classified === 'office' && doorAbsent ? 'unsupported' : classified;
  const tooLargeByDeclaration = !!file && typeof file.size === 'number' && file.size > limitFor(kind);
  const pdfOutside = kind === 'pdf' && isMobile;
  const needsBody = open && !!file && kind !== 'unsupported' && !tooLargeByDeclaration && !pdfOutside;
  // Bumped by the busy state's retry: the door is asked again.
  const [attempt, setAttempt] = React.useState(0);

  const key = file ? fileKey(file, index) : '';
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

  React.useEffect(() => {
    if (!needsBody || !file) return;
    const controller = new AbortController();
    let live = true;
    if (kind === 'office') {
      const slow = setTimeout(() => {
        if (live) setState({ status: 'generating' });
      }, GENERATING_AFTER_MS);
      (async () => {
        try {
          const { url, truncation } = await resolvePreview(file, index);
          // The PDF copy's link is the view's own, never the download's:
          // the remembered URL stays the original file's.
          if (live) setState({ status: 'ready', url, sheetRows: truncation?.maxSheetRows });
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
      })();
      return () => {
        live = false;
        clearTimeout(slow);
      };
    }
    (async () => {
      let url: string;
      try {
        url = await resolve(file, index);
      } catch (err) {
        if (!live) return;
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
  }, [needsBody, key, kind, resolve, resolvePreview, setState, attempt]);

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
  const openInNewTab = React.useCallback(async () => {
    if (!file) return;
    if (previewCopyUrl) {
      // Synchronously, inside the click: a phone's browser lets a new tab
      // open only from the gesture itself.
      window.open(previewCopyUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      const url = resolvedUrl ?? (await resolve(file, index));
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setState({
        status: 'error',
        message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed'),
      });
    }
  }, [file, index, previewCopyUrl, resolvedUrl, resolve, setState, tr]);

  const download = React.useCallback(async () => {
    if (!file) return;
    if (onDownload) {
      onDownload(file, index);
      return;
    }
    try {
      const url = resolvedUrl ?? (await resolve(file, index));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setState({
        status: 'error',
        message: err instanceof Error && err.message ? err.message : tr('fields.filePreview.loadFailed'),
      });
    }
  }, [file, index, onDownload, resolvedUrl, resolve, setState, tr]);

  const retry = React.useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, [setState]);

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      // Stopped too: a grid row behind a portal still hears React's bubble.
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        go(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        go(-1);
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
      <Download className="mr-2 size-4" aria-hidden="true" />
      {t('fields.filePreview.download')}
    </Button>
  );
  const newTabButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => void openInNewTab()}>
      <ExternalLink className="mr-2 size-4" aria-hidden="true" />
      {t('fields.filePreview.openInNewTab')}
    </Button>
  );

  // A workbook converted from a cut copy says so, beside the view.
  const sheetRowsNote = (limit: number | undefined) =>
    limit ? (
      <p className="text-xs text-muted-foreground" data-preview-truncation="sheets">
        {t('fields.filePreview.truncatedSheets', { limit })}
      </p>
    ) : null;

  const doorRefusal = state.status === 'door' ? state.refusal : undefined;
  let body: React.ReactNode;
  if (kind === 'unsupported' || doorRefusal === 'unsupported') {
    body = notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.unsupported'), 'unsupported', downloadButton);
  } else if (tooLargeByDeclaration || state.status === 'tooLarge' || doorRefusal === 'tooLarge') {
    body = notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.tooLarge'), 'too-large', downloadButton);
  } else if (pdfOutside) {
    body = notice(<ExternalLink className="size-10" aria-hidden="true" />, t('fields.filePreview.pdfOutside'), 'pdf-outside', newTabButton);
  } else if (state.status === 'loading') {
    body = notice(<Loader2 className="size-6 animate-spin" aria-hidden="true" />, t('fields.filePreview.loading'), 'loading');
  } else if (state.status === 'generating') {
    body = notice(<Loader2 className="size-6 animate-spin" aria-hidden="true" />, t('fields.filePreview.generating'), 'generating');
  } else if (doorRefusal === 'passwordProtected') {
    body = notice(<Lock className="size-10" aria-hidden="true" />, t('fields.filePreview.passwordProtected'), 'password-protected', downloadButton);
  } else if (doorRefusal === 'converterBusy') {
    body = notice(
      <AlertTriangle className="size-10" aria-hidden="true" />,
      t('fields.filePreview.converterBusy'),
      'converter-busy',
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={retry}>
          <RotateCw className="mr-2 size-4" aria-hidden="true" />
          {t('fields.filePreview.retry')}
        </Button>
        {downloadButton}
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
      <div className="flex h-full items-center justify-center" data-preview-state="image">
        <LightboxImageView
          url={state.url}
          name={file.name}
          index={index}
          className="max-h-full max-w-full rounded-md object-contain"
          onError={() => setState({ status: 'error', message: tr('fields.filePreview.loadFailed') })}
        />
      </div>
    );
  } else if (kind === 'office' && isMobile) {
    // The PDF copy is ready; a phone opens it as it opens any PDF.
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
        className="size-full rounded-md border-0"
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
      <div className="flex h-full flex-col gap-2" data-preview-state="csv">
        {state.truncated && (
          <p className="text-xs text-muted-foreground">{t('fields.filePreview.truncatedRows', { limit: TEXT_ROW_LIMIT })}</p>
        )}
        {header.length === 0 ? (
          notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.empty'), 'empty')
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-md border">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  {header.map((cell, i) => (
                    <th key={i} className="whitespace-nowrap border-b px-2 py-1 text-left font-medium">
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
      <div className="flex h-full flex-col gap-2" data-preview-state="text">
        {state.truncated && (
          <p className="text-xs text-muted-foreground">{t('fields.filePreview.truncatedLines', { limit: TEXT_ROW_LIMIT })}</p>
        )}
        {state.text ? (
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 font-mono text-xs">
            {state.text}
          </pre>
        ) : (
          notice(<FileX className="size-10" aria-hidden="true" />, t('fields.filePreview.empty'), 'empty')
        )}
      </div>
    );
  }

  const iconButton = 'size-11 sm:size-8';
  // React events bubble out of a portal along the React TREE: a click in the
  // dialog would otherwise reach the grid row or card that opened it.
  const keepInside = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MobileDialogContent
        // A viewport-relative cap keeps a margin at every width; the fixed cap
        // applies only where the window is wider than it plus a gutter.
        className="flex flex-col gap-3 sm:h-[85vh] sm:max-h-[85vh] sm:max-w-[92vw] xl:max-w-5xl"
        onKeyDown={handleKeyDown}
        onClick={keepInside}
        onDoubleClick={keepInside}
        onPointerDown={keepInside}
        onMouseDown={keepInside}
        data-testid="file-preview-dialog"
      >
        <div className="flex min-w-0 items-center gap-1 pr-10">
          <DialogTitle className="min-w-0 flex-1 truncate text-base" title={file.name}>
            {file.name || t('fields.filePreview.title')}
          </DialogTitle>
          {count > 1 && (
            <>
              <span className="px-1 text-xs tabular-nums text-muted-foreground">
                {t('fields.image.counter', { current: index + 1, total: count })}
              </span>
              <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => go(-1)} aria-label={t('fields.filePreview.previous')}>
                <ChevronLeft className="size-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => go(1)} aria-label={t('fields.filePreview.next')}>
                <ChevronRight className="size-4" aria-hidden="true" />
              </Button>
            </>
          )}
          <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => void download()} aria-label={t('fields.filePreview.download')}>
            <Download className="size-4" aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => void openInNewTab()} aria-label={t('fields.filePreview.openInNewTab')}>
            <ExternalLink className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <DialogDescription className="sr-only">{t('fields.filePreview.title')}</DialogDescription>
        <div className={cn('min-h-0 flex-1')}>{body}</div>
      </MobileDialogContent>
    </Dialog>
  );
}
