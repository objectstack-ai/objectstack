// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Office preview converter: where it is, which files go to it, and the one
 * request that turns a document into a PDF.
 *
 * ## Configuration comes from the host alone
 *
 * The converter is a Gotenberg-compatible service this deployment reaches over
 * HTTP. Its address and credentials are host configuration: a plugin option, a
 * `mountStorageRoutes` option, or one of the `OS_STORAGE_PREVIEW_*` environment
 * variables below (an option wins over its variable). ⛔ None of them is a key
 * in the `storage` settings namespace: an administrator inside a deployment who
 * could set the address could send every file of the deployment to a host of
 * their choosing — the rule `keyPrefix` already follows.
 *
 * Nothing is guessed. No address is `unconfigured`, and the preview doors
 * answer "not configured" without reading a byte. An address that does not
 * parse, credentials written inside the URL, or a username without a password
 * (or the reverse) is `misconfigured`: said once at start, and every request is
 * then answered as not configured, as `service-print` does.
 *
 * ## The address and credentials never leave this module in text
 *
 * No log line and no error message carries the URL's path, the username or the
 * password: {@link describeConverterUrl} gives the scheme and host only.
 *
 * ## What is sent
 *
 * One `POST {converter}/forms/libreoffice/convert`, multipart, Basic Auth, the
 * file under a name this code generates (`source.<sendAs>`) — never the user's
 * file name. Only the types on {@link PREVIEWABLE_TYPES} are ever sent: the
 * converter accepts many more (html among them), and nothing outside the list
 * reaches it. Nor do bytes that are not such a document
 * ({@link looksLikeOfficeFile}, asked by the door before it converts). A spreadsheet is sent with `singlePage=true`, so a wide sheet is
 * not cut across pages. Only the first pages are converted
 * (`nativePages=1-<maxPages>`, default 50): conversion time follows the
 * page count, not the file size. An `.xlsx`, `.xlsm` or `.xltx` is first cut to the first rows of
 * each sheet (`maxSheetRows`, default 1,000, and `maxWorkbookRows` in all,
 * default 10,000; `preview-xlsx-cut.ts`), because the converter lays out the
 * whole workbook before its first page. The answer is accepted only when its bytes begin with
 * `%PDF`.
 */

import { createHash } from 'node:crypto';

/** The environment variable naming the converter's base URL. */
export const PREVIEW_CONVERTER_URL_ENV = 'OS_STORAGE_PREVIEW_CONVERTER_URL';
/** The environment variable naming the converter's Basic Auth username. */
export const PREVIEW_CONVERTER_USERNAME_ENV = 'OS_STORAGE_PREVIEW_CONVERTER_USERNAME';
/** The environment variable naming the converter's Basic Auth password. */
export const PREVIEW_CONVERTER_PASSWORD_ENV = 'OS_STORAGE_PREVIEW_CONVERTER_PASSWORD';
/** The environment variable naming the largest source file sent for conversion, in MB (MiB). */
export const PREVIEW_MAX_SOURCE_MB_ENV = 'OS_STORAGE_PREVIEW_MAX_SOURCE_MB';
/** The environment variable naming how long one conversion may take, in seconds. */
export const PREVIEW_TIMEOUT_SECONDS_ENV = 'OS_STORAGE_PREVIEW_TIMEOUT_SECONDS';
/** The environment variable naming how many pages of a document the preview converts. */
export const PREVIEW_MAX_PAGES_ENV = 'OS_STORAGE_PREVIEW_MAX_PAGES';
/** The environment variable naming how many rows of each sheet an `.xlsx` preview converts (objectstack#42573). */
export const PREVIEW_MAX_SHEET_ROWS_ENV = 'OS_STORAGE_PREVIEW_MAX_SHEET_ROWS';
/** The environment variable naming how many rows of a whole `.xlsx` workbook a preview converts (objectstack#42573). */
export const PREVIEW_MAX_WORKBOOK_ROWS_ENV = 'OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS';

/** The source cap when none is configured, in MB (MiB). */
export const DEFAULT_PREVIEW_MAX_SOURCE_MB = 30;
/**
 * The conversion timeout when none is configured, in seconds: BELOW
 * Gotenberg's own default request limit (30 s), so this deadline fires first.
 * The converter answers its own timeout with a 503, the same status as a full
 * queue, and the two cannot be told apart; a document that is always too slow
 * must be recorded as `timeout`, never mistaken for a busy converter and sent
 * again on every open. A host that raises this keeps the converter's
 * `API_TIMEOUT` above it.
 */
export const DEFAULT_PREVIEW_TIMEOUT_SECONDS = 25;
/**
 * The pages converted when no cap is configured. Conversion time follows the
 * page count, not the file size: a 30 MB cells-only workbook lays out as tens
 * of thousands of pages and takes minutes on one CPU, which no source-size cap
 * prevents. A preview shows the first pages; the whole file is a download.
 */
export const DEFAULT_PREVIEW_MAX_PAGES = 50;
/**
 * The rows of each sheet an `.xlsx` preview converts when none is configured
 * (objectstack#42573), the same as the CSV view's first 1,000 rows. The
 * converter lays out a whole workbook before it writes a page, so a sheet of
 * hundreds of thousands of rows times out however few pages are asked for;
 * the preview converts a copy cut to these rows (`preview-xlsx-cut.ts`).
 */
export const DEFAULT_PREVIEW_MAX_SHEET_ROWS = 1000;
/** The rows of a whole `.xlsx` workbook a preview converts when none is configured (objectstack#42573). */
export const DEFAULT_PREVIEW_MAX_WORKBOOK_ROWS = 10_000;

/** The host's preview options: a plugin option or a `mountStorageRoutes` option. Each wins over its variable. */
export interface StoragePreviewOptions {
  /** The converter's base URL (`http://gotenberg:3000`). Environment: `OS_STORAGE_PREVIEW_CONVERTER_URL`. */
  converterUrl?: string;
  /** Basic Auth username. Environment: `OS_STORAGE_PREVIEW_CONVERTER_USERNAME`. */
  converterUsername?: string;
  /** Basic Auth password. Environment: `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD`. A secret: never logged. */
  converterPassword?: string;
  /** The largest source file sent for conversion, in MB (MiB). Environment: `OS_STORAGE_PREVIEW_MAX_SOURCE_MB`. @default 30 */
  maxSourceMb?: number;
  /** How long one conversion may take, in seconds. Environment: `OS_STORAGE_PREVIEW_TIMEOUT_SECONDS`. @default 25 */
  timeoutSeconds?: number;
  /** How many pages are converted, from the first. Environment: `OS_STORAGE_PREVIEW_MAX_PAGES`. @default 50 */
  maxPages?: number;
  /** How many rows of each sheet an `.xlsx` preview converts. Environment: `OS_STORAGE_PREVIEW_MAX_SHEET_ROWS`. @default 1000 */
  maxSheetRows?: number;
  /** How many rows of a whole `.xlsx` workbook a preview converts. Environment: `OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS`. @default 10000 */
  maxWorkbookRows?: number;
}

/** A converter that is fully configured. */
export interface ResolvedPreviewConverter {
  /** The base URL, without a trailing slash. Never logged: describe it with {@link describeConverterUrl}. */
  url: string;
  /** Basic Auth credentials, or `null` when the converter takes none. Never logged. */
  credentials: { username: string; password: string } | null;
  /** The source cap, in bytes. */
  maxSourceBytes: number;
  /** The conversion timeout, in milliseconds. */
  timeoutMs: number;
  /** The pages converted, from the first (sent as `nativePages=1-<maxPages>`). */
  maxPages: number;
  /** The rows of each sheet an `.xlsx` preview converts. */
  maxSheetRows: number;
  /** The rows of a whole `.xlsx` workbook a preview converts. */
  maxWorkbookRows: number;
}

/** The configuration as read: a converter, or why there is none. */
export type PreviewConverterResolution =
  | { state: 'configured'; resolved: ResolvedPreviewConverter }
  | { state: 'unconfigured' }
  | { state: 'misconfigured'; reason: string };

/** A configured string: non-empty after trimming, or nothing. */
function setting(option: string | undefined, env: string | undefined): string | undefined {
  const value = option !== undefined ? option : env;
  if (value === undefined) return undefined;
  const trimmed = String(value).trim();
  return trimmed === '' ? undefined : trimmed;
}

/** A configured positive number, the default when unset, or the sentence naming what is wrong. */
function positiveNumber(
  option: number | undefined,
  env: string | undefined,
  fallback: number,
  name: string,
): number | string {
  if (option !== undefined) {
    return typeof option === 'number' && Number.isFinite(option) && option > 0
      ? option
      : `${name} must be a positive number.`;
  }
  const raw = setting(undefined, env);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : `${name} must be a positive number.`;
}

/**
 * The converter URL as a log line or a message may name it: its scheme and
 * host, never its path, credentials or query; for a value that does not parse,
 * a statement that it does not, never the value.
 */
export function describeConverterUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '(a value that is not a URL)';
  }
}

/**
 * Read the converter from the host's options and the environment. Pure: the
 * same inputs always give the same answer.
 */
export function resolvePreviewConverter(
  options: StoragePreviewOptions | undefined,
  env: Readonly<Record<string, string | undefined>>,
): PreviewConverterResolution {
  const opts = options ?? {};
  const url = setting(opts.converterUrl, env[PREVIEW_CONVERTER_URL_ENV]);
  const username = setting(opts.converterUsername, env[PREVIEW_CONVERTER_USERNAME_ENV]);
  const password = setting(opts.converterPassword, env[PREVIEW_CONVERTER_PASSWORD_ENV]);
  if (url === undefined) {
    if (username !== undefined || password !== undefined) {
      return {
        state: 'misconfigured',
        reason:
          `Preview converter credentials are set but ${PREVIEW_CONVERTER_URL_ENV} (or preview.converterUrl) is not, ` +
          'so there is no converter to send them to. Set the converter address, or remove the credentials.',
      };
    }
    return { state: 'unconfigured' };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    parsed = null;
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    return {
      state: 'misconfigured',
      reason: `${PREVIEW_CONVERTER_URL_ENV} (or preview.converterUrl) must be an http:// or https:// URL; it is ${describeConverterUrl(url)}.`,
    };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    // Credentials inside the URL would ride every line that names it; the
    // value is not echoed here either.
    return {
      state: 'misconfigured',
      reason:
        `${PREVIEW_CONVERTER_URL_ENV} (or preview.converterUrl) carries credentials (user:password@). Move them to ` +
        `${PREVIEW_CONVERTER_USERNAME_ENV} and ${PREVIEW_CONVERTER_PASSWORD_ENV} and remove them from the URL.`,
    };
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return {
      state: 'misconfigured',
      reason: `${PREVIEW_CONVERTER_URL_ENV} (or preview.converterUrl) must be the converter's base URL, with no query or fragment; it is ${describeConverterUrl(url)} with one.`,
    };
  }
  if ((username === undefined) !== (password === undefined)) {
    return {
      state: 'misconfigured',
      reason:
        `The preview converter needs both ${PREVIEW_CONVERTER_USERNAME_ENV} and ${PREVIEW_CONVERTER_PASSWORD_ENV} ` +
        '(or preview.converterUsername and preview.converterPassword), or neither; only one is set.',
    };
  }

  const maxSourceMb = positiveNumber(opts.maxSourceMb, env[PREVIEW_MAX_SOURCE_MB_ENV], DEFAULT_PREVIEW_MAX_SOURCE_MB, `${PREVIEW_MAX_SOURCE_MB_ENV} (or preview.maxSourceMb)`);
  if (typeof maxSourceMb === 'string') return { state: 'misconfigured', reason: maxSourceMb };
  const timeoutSeconds = positiveNumber(opts.timeoutSeconds, env[PREVIEW_TIMEOUT_SECONDS_ENV], DEFAULT_PREVIEW_TIMEOUT_SECONDS, `${PREVIEW_TIMEOUT_SECONDS_ENV} (or preview.timeoutSeconds)`);
  if (typeof timeoutSeconds === 'string') return { state: 'misconfigured', reason: timeoutSeconds };
  const maxPages = positiveNumber(opts.maxPages, env[PREVIEW_MAX_PAGES_ENV], DEFAULT_PREVIEW_MAX_PAGES, `${PREVIEW_MAX_PAGES_ENV} (or preview.maxPages)`);
  if (typeof maxPages === 'string') return { state: 'misconfigured', reason: maxPages };
  if (!Number.isInteger(maxPages)) {
    return { state: 'misconfigured', reason: `${PREVIEW_MAX_PAGES_ENV} (or preview.maxPages) must be a whole number of pages.` };
  }
  const rows: Record<'maxSheetRows' | 'maxWorkbookRows', number> = { maxSheetRows: 0, maxWorkbookRows: 0 };
  for (const [key, envName, fallback] of [
    ['maxSheetRows', PREVIEW_MAX_SHEET_ROWS_ENV, DEFAULT_PREVIEW_MAX_SHEET_ROWS],
    ['maxWorkbookRows', PREVIEW_MAX_WORKBOOK_ROWS_ENV, DEFAULT_PREVIEW_MAX_WORKBOOK_ROWS],
  ] as const) {
    const value = positiveNumber(opts[key], env[envName], fallback, `${envName} (or preview.${key})`);
    if (typeof value === 'string') return { state: 'misconfigured', reason: value };
    if (!Number.isInteger(value)) {
      return { state: 'misconfigured', reason: `${envName} (or preview.${key}) must be a whole number of rows.` };
    }
    rows[key] = value;
  }

  return {
    state: 'configured',
    resolved: {
      url: url.replace(/\/+$/, ''),
      credentials: username !== undefined && password !== undefined ? { username, password } : null,
      maxSourceBytes: Math.floor(maxSourceMb * 1024 * 1024),
      timeoutMs: Math.floor(timeoutSeconds * 1000),
      maxPages,
      maxSheetRows: rows.maxSheetRows,
      maxWorkbookRows: rows.maxWorkbookRows,
    },
  };
}

// ── Which files are previewable ─────────────────────────────────────────────

/** One previewable type: what it is called, how the converter is told of it, and how it is laid out. */
export interface PreviewableType {
  ext:
    | 'docx' | 'docm' | 'dotx' | 'doc' | 'odt' | 'rtf' | 'wps'
    | 'xlsx' | 'xlsm' | 'xltx' | 'xls' | 'ods' | 'et'
    | 'pptx' | 'pptm' | 'potx' | 'ppsx' | 'ppt' | 'pps' | 'odp' | 'dps';
  /**
   * The extension the converter is told. The converter refuses a name whose
   * extension is not on its own list before it looks at the bytes, and `et`
   * and `dps` (WPS Office) are not on it: they go under the Microsoft type
   * whose binary format they share. The document's type is read from its bytes.
   */
  sendAs: string;
  /** Converted one page per sheet. */
  spreadsheet: boolean;
  /** An OOXML workbook: long sheets are cut to their first rows before it is sent (`preview-xlsx-cut.ts`). */
  cutRows: boolean;
}

function document(ext: PreviewableType['ext'], sendAs: string = ext): PreviewableType {
  return { ext, sendAs, spreadsheet: false, cutRows: false };
}

function workbook(ext: PreviewableType['ext'], sendAs: string = ext): PreviewableType {
  return { ext, sendAs, spreadsheet: true, cutRows: ext === 'xlsx' || ext === 'xlsm' || ext === 'xltx' };
}

/**
 * The previewable types, by recorded MIME type in lower case. Nothing outside
 * this list is ever sent to the converter. A macro-enabled file is only turned
 * into a PDF: a macro bound to a document's events does not run in the pinned converter.
 */
export const PREVIEWABLE_TYPES: Readonly<Record<string, PreviewableType>> = Object.freeze({
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': document('docx'),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': workbook('xlsx'),
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': document('pptx'),
  'application/msword': document('doc'),
  'application/vnd.ms-excel': workbook('xls'),
  // A `.pps` is recorded under this type too: it is the same format.
  'application/vnd.ms-powerpoint': document('ppt'),
  'application/vnd.ms-word.document.macroenabled.12': document('docm'),
  'application/vnd.ms-excel.sheet.macroenabled.12': workbook('xlsm'),
  'application/vnd.ms-powerpoint.presentation.macroenabled.12': document('pptm'),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template': document('dotx'),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template': workbook('xltx'),
  'application/vnd.openxmlformats-officedocument.presentationml.template': document('potx'),
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow': document('ppsx'),
  'application/vnd.oasis.opendocument.text': document('odt'),
  'application/vnd.oasis.opendocument.spreadsheet': workbook('ods'),
  'application/vnd.oasis.opendocument.presentation': document('odp'),
  'application/rtf': document('rtf'),
  'text/rtf': document('rtf'),
  'application/x-rtf': document('rtf'),
  // WPS Office. Linux desktops record the first form, Windows the second.
  'application/wps-office.wps': document('wps'),
  'application/wps-office.et': workbook('et', 'xls'),
  'application/wps-office.dps': document('dps', 'ppt'),
  'application/kswps': document('wps'),
  'application/kset': workbook('et', 'xls'),
  'application/ksdps': document('dps', 'ppt'),
});

/** The same list by file extension: the fallback when the recorded MIME type names none of the above. */
const PREVIEWABLE_BY_EXTENSION: Readonly<Record<string, PreviewableType>> = Object.freeze({
  ...Object.fromEntries(Object.values(PREVIEWABLE_TYPES).map((t) => [t.ext, t])),
  pps: document('pps'),
});

/** Every previewable extension, as a refusal names them. */
export const PREVIEWABLE_EXTENSIONS: readonly string[] = Object.freeze(Object.keys(PREVIEWABLE_BY_EXTENSION));

/**
 * The MIME types an upload commonly records for a file whose real type only
 * its name tells: a browser or a client that does not know the type. Only for
 * these is the extension consulted; a file recorded as any other type (a PDF,
 * an image, HTML) is never re-read as an Office file because of its name.
 * `application/vnd.ms-works` is here because the common MIME tables give it to
 * every `.wps` file, WPS Office's included.
 */
const UNSPECIFIC_MIME_TYPES = new Set(['', 'application/octet-stream', 'application/zip', 'binary/octet-stream', 'application/vnd.ms-works']);

/**
 * The previewable type of a file, decided from its recorded MIME type with the
 * extension of its name as the fallback for an unspecific type, or `null`.
 */
export function previewableTypeOf(file: { mime_type?: string | null; name?: string | null }): PreviewableType | null {
  const essence = String(file.mime_type ?? '').split(';')[0].trim().toLowerCase();
  const byMime = PREVIEWABLE_TYPES[essence];
  if (byMime) return byMime;
  if (!UNSPECIFIC_MIME_TYPES.has(essence)) return null;
  const name = String(file.name ?? '');
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return PREVIEWABLE_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? null;
}

// ── Whether the bytes are such a document ───────────────────────────────────

/** What an Office document begins with, whatever its extension says. */
const OFFICE_SIGNATURES: readonly Buffer[] = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // ZIP: OOXML and OpenDocument
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), // OLE: doc, xls, ppt, WPS, and a password-protected OOXML file
  Buffer.from('{\\rtf', 'latin1'),
];

/** How much of a file is looked at to tell text from binary. */
const TEXT_PROBE_BYTES = 4096;

/** An Excel stream with no OLE container around it (BIFF 2 to 5), as old Excel and small report exporters write. */
function isBareExcelStream(source: Buffer): boolean {
  return (
    source.length >= 4 &&
    source[0] === 0x09 &&
    [0x00, 0x02, 0x04, 0x08].includes(source[1]) &&
    source[2] >= 4 && source[2] <= 16 &&
    source[3] === 0
  );
}

/** Text of any encoding: a UTF-16 byte order mark, or no control character but white space. */
function isText(source: Buffer): boolean {
  if (source.length === 0) return false;
  if (source.length >= 2 && ((source[0] === 0xff && source[1] === 0xfe) || (source[0] === 0xfe && source[1] === 0xff))) return true;
  return source.subarray(0, TEXT_PROBE_BYTES).every((byte) => byte >= 0x20 || (byte >= 0x09 && byte <= 0x0d));
}

/**
 * Whether the bytes can be the Office document their type says (objectstack#46959).
 * The converter opens bytes it does not know as plain text, so a damaged file
 * would come back as pages of random characters in a valid PDF.
 *
 * Any known container passes for any type: a document saved under another
 * Office extension opens today. A `.doc` or `.xls` may also be text, because
 * programs export web pages, XML and tab-separated tables under those names,
 * and Word and Excel open them. Only the first bytes are read: a file damaged
 * further in is the converter's to refuse.
 */
export function looksLikeOfficeFile(source: Buffer, type: PreviewableType): boolean {
  if (OFFICE_SIGNATURES.some((signature) => source.subarray(0, signature.length).equals(signature))) return true;
  if (type.ext === 'xls' && isBareExcelStream(source)) return true;
  return (type.ext === 'doc' || type.ext === 'xls') && isText(source);
}

// ── The request ─────────────────────────────────────────────────────────────

/**
 * Why a conversion produced no PDF. Each is answered with its own code
 * (`preview-door.ts`):
 *
 *  - `password_protected` — the converter's 400 saying a password is needed;
 *  - `conversion_failed`  — any other 400 or a 500 (the document's own
 *                           failure), or a 200 whose bytes are not a PDF;
 *  - `busy`               — a 503 or 429 (a full queue, or the converter's own
 *                           timeout, which it answers 503 too);
 *  - `timeout`            — no answer within the configured timeout, counted
 *                           from sending, so it includes any time the request
 *                           waited in the converter's queue (the door decides
 *                           whether it is the file's own);
 *  - `limit_reached`      — a 402: whoever runs the converter counts
 *                           conversions, and this deployment has used up its
 *                           allowance for the month. Every 402 on the
 *                           converter's address reads so, a gateway's
 *                           included; a Gotenberg itself never answers it;
 *  - `unreachable`        — no answer about the document at all: the request
 *                           never arrived, or the converter or a proxy in front
 *                           of it answered a status that is not the document's
 *                           (401, 403, 404, 502, 504, …).
 */
export type ConversionFailure = 'password_protected' | 'conversion_failed' | 'busy' | 'timeout' | 'limit_reached' | 'unreachable';

/** The outcome of one conversion. */
export type ConversionOutcome = { ok: true; pdf: Buffer } | { ok: false; failure: ConversionFailure; detail: string };

/** The `fetch` the client sends with; injected by tests. */
export type PreviewFetch = (input: string, init: RequestInit) => Promise<Response>;

const PDF_SIGNATURE = Buffer.from('%PDF', 'latin1');

function authHeaders(converter: ResolvedPreviewConverter): Record<string, string> {
  if (!converter.credentials) return {};
  const token = Buffer.from(`${converter.credentials.username}:${converter.credentials.password}`, 'utf8').toString('base64');
  return { authorization: `Basic ${token}` };
}

function isAbort(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Convert one document. Never throws for a converter outcome: a refusal, a
 * non-PDF answer, a 503, a timeout and a transport failure each come back as
 * a {@link ConversionOutcome}. `detail` names the status, never the address.
 */
export async function convertToPdf(
  converter: ResolvedPreviewConverter,
  source: Buffer,
  type: PreviewableType,
  fetchImpl: PreviewFetch = fetch as PreviewFetch,
): Promise<ConversionOutcome> {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(source)]), `source.${type.sendAs}`);
  if (type.spreadsheet) form.append('singlePage', 'true');
  // Only the first pages are laid out: conversion time follows the page count.
  form.append('nativePages', `1-${converter.maxPages}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), converter.timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(`${converter.url}/forms/libreoffice/convert`, {
      method: 'POST',
      headers: authHeaders(converter),
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (isAbort(err)) return { ok: false, failure: 'timeout', detail: `no answer within ${converter.timeoutMs} ms` };
    return { ok: false, failure: 'unreachable', detail: 'the converter could not be reached' };
  }
  try {
    if (response.status === 503 || response.status === 429) {
      return { ok: false, failure: 'busy', detail: `the converter answered ${response.status}` };
    }
    if (response.status === 402) {
      return { ok: false, failure: 'limit_reached', detail: 'the converter answered 402: the preview allowance is used up' };
    }
    if (response.status === 400) {
      const text = await response.text().catch(() => '');
      return /password/i.test(text)
        ? { ok: false, failure: 'password_protected', detail: 'the converter answered 400: a password is required' }
        : { ok: false, failure: 'conversion_failed', detail: 'the converter answered 400' };
    }
    if (response.status === 500) {
      return { ok: false, failure: 'conversion_failed', detail: 'the converter answered 500' };
    }
    if (response.status !== 200) {
      // Not an answer about the document (credentials, a wrong address, a
      // proxy's 502 / 504): the converter's state, never recorded on the file.
      return { ok: false, failure: 'unreachable', detail: `the converter answered ${response.status}` };
    }
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.length < PDF_SIGNATURE.length || !pdf.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE)) {
      return { ok: false, failure: 'conversion_failed', detail: 'the converter answered 200 with bytes that are not a PDF' };
    }
    return { ok: true, pdf };
  } catch (err) {
    if (isAbort(err)) return { ok: false, failure: 'timeout', detail: `no answer within ${converter.timeoutMs} ms` };
    return { ok: false, failure: 'conversion_failed', detail: 'the converter answer could not be read' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The converter's version (`GET {converter}/version`), or `'unknown'` when it
 * cannot be read. Recorded beside a preview outcome, so a converter upgrade
 * allows a failed file one new attempt.
 */
export async function readConverterVersion(
  converter: ResolvedPreviewConverter,
  fetchImpl: PreviewFetch = fetch as PreviewFetch,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(converter.timeoutMs, 5000));
  try {
    const response = await fetchImpl(`${converter.url}/version`, {
      method: 'GET',
      headers: authHeaders(converter),
      signal: controller.signal,
    });
    if (response.status !== 200) return 'unknown';
    const text = (await response.text()).trim();
    return text === '' ? 'unknown' : text.slice(0, 64);
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * objectstack#42570 — what a stored copy was made with, as one short hash: the
 * converter version and the limits in force (the page cap, and for a workbook
 * whose rows are cut the two row limits). Recorded beside a preview outcome,
 * so a changed limit allows a file one new attempt as a converter upgrade does.
 */
export function previewRecipe(
  converter: Pick<ResolvedPreviewConverter, 'maxPages' | 'maxSheetRows' | 'maxWorkbookRows'>,
  type: PreviewableType,
  converterVersion: string,
): string {
  const parts: Array<string | number> = [converterVersion, converter.maxPages];
  if (type.cutRows) parts.push(converter.maxSheetRows, converter.maxWorkbookRows);
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}
