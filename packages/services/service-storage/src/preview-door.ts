// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The preview door's work after the download gate has admitted the caller:
 * find or make the PDF copy of an Office file, or say why there is none.
 *
 * ## The derived PDF
 *
 * Stored at {@link previewDerivedKey} — a key derived from the file id under
 * one dedicated sub-prefix, written through the same `storage` service, so it
 * lands inside the deployment's own `keyPrefix`. It has NO `sys_file` row: a
 * row with no owner would be readable by the whole organization. It is judged
 * by its source file alone (the doors ask the download gate for the source),
 * and it lives as long as the source does (the lifecycle card deletes it
 * wherever the source's bytes are deleted).
 *
 * ## The state on the source row
 *
 * `sys_file.preview_state` — storage-owned and read-only, a JSON text of
 * {@link PreviewState}. A permanent failure (a password, a document the
 * converter refuses or answers with non-PDF bytes, a conversion that runs past
 * the timeout) is recorded and answered from the record on the next request,
 * so a file that always fails does not occupy the converter every time it is
 * opened. Only failures that are the document's own are recorded: a 400 or a
 * 500 from the converter, a non-PDF answer, and this side's own timeout under
 * the conditions below. A changed converter version allows one new attempt,
 * and a `ready`
 * record made by another converter version is converted again and overwritten.
 * A converter that is busy (its 503) or unreachable is NOT recorded: that is
 * the converter's state at this moment, not the file's, and recording it would
 * leave a good file unpreviewable until the converter is upgraded.
 *
 * ## When a timeout is recorded
 *
 * The timeout runs from the moment the request is sent, and the converter
 * may hold a request in its own queue before converting it; this side cannot
 * see when its conversion starts. So a timeout is recorded only when the
 * waiting cannot have been behind this process's own work:
 *
 *  - the conversion was ALONE: no other conversion from this process was in
 *    flight at any moment between sending it and its timeout. A timeout that
 *    overlapped another of this process's conversions is answered
 *    `PREVIEW_CONVERTER_TIMEOUT` and NOT recorded; the next open tries again.
 *  - and it is the file's SECOND alone timeout in a row with the same
 *    converter version, counted in this process's memory. The first is
 *    answered and not recorded. Any other outcome for the file forgets the
 *    count; a restart forgets it too (one extra attempt, never a wrong record).
 *
 * The remaining limit: other processes (or other deployments) sending to the
 * same converter are invisible here. A file can still be recorded as a
 * timeout when, on two alone attempts in a row, it waited behind their work
 * for the whole timeout.
 *
 * ## Bounds
 *
 * The source cap is judged from `sys_file.size` before any byte is read, and
 * again on the bytes read. Requests for the same file in one process share one
 * conversion; at most {@link MAX_CONVERSIONS_IN_FLIGHT} conversions run at once
 * per process and the rest wait. No distributed lock: the key is fixed, so two
 * processes converting the same file write the same object.
 *
 * ## Logging
 *
 * One line per conversion: file id, source size, duration, outcome. Never the
 * file name, any content, or the converter's address.
 */

import type { IStorageService } from '@objectstack/spec/contracts';
import type { FileRecord, StorageMetadataStore } from './metadata-store.js';
import {
  convertToPdf,
  previewableTypeOf,
  readConverterVersion,
  type ConversionFailure,
  type ConversionOutcome,
  type PreviewableType,
  type PreviewConverterResolution,
  type PreviewFetch,
  type ResolvedPreviewConverter,
} from './preview-converter.js';
import { cutXlsxForPreview } from './preview-xlsx-cut.js';
import type { PreviewRefusalCode } from './preview-copy.js';

/** The sub-prefix every derived preview PDF is stored under. */
export const PREVIEW_DERIVED_PREFIX = '_derived/preview/';

/** The storage key of a file's derived preview PDF. */
export function previewDerivedKey(fileId: string): string {
  return `${PREVIEW_DERIVED_PREFIX}${fileId}.pdf`;
}

/** The storage-owned `sys_file` column the preview outcome is recorded in. */
export const PREVIEW_STATE_COLUMN = 'preview_state';

/** What `sys_file.preview_state` records, as JSON text. */
export interface PreviewState {
  status: 'ready' | 'failed';
  /** The refusal code a `failed` record is answered with. */
  reason?: PreviewRefusalCode;
  /** The converter version that produced this outcome (`GET /version`), or `'unknown'`. */
  converterVersion: string;
  /** When the outcome was recorded (ISO 8601). */
  at: string;
  /** objectstack#42573 — on a `ready` record of an `.xlsx`: the copy converted held only these rows. */
  truncation?: PreviewTruncation;
}

/**
 * objectstack#42573 — what the derived PDF of an `.xlsx` leaves out: it was
 * converted from a copy holding at most `maxSheetRows` rows of each sheet and
 * `maxWorkbookRows` in all. Present only when some sheet lost rows.
 */
export interface PreviewTruncation {
  maxSheetRows: number;
  maxWorkbookRows: number;
}

/** Conversions allowed in flight at once in one process. */
export const MAX_CONVERSIONS_IN_FLIGHT = 2;

/** How long a read of the converter's version is reused, in milliseconds. */
const VERSION_TTL_MS = 5 * 60 * 1000;

/** A refusal, in the door's terms. */
export interface PreviewRefusal {
  ok: false;
  status: number;
  code: PreviewRefusalCode;
  message: string;
}

/** The door's answer: the derived PDF's key, or why there is none. */
export type PreviewAnswer = { ok: true; key: string; truncation?: PreviewTruncation } | PreviewRefusal;

const REFUSALS: Record<PreviewRefusalCode, { status: number; message: string }> = {
  // 404, not 501: a deployment with no converter is working as configured,
  // and a 5xx would put an `error` line in the server-fault log on every
  // preview a person opens (the declared-capability-absence exemption covers
  // the standard `NOT_IMPLEMENTED` code only). The code tells it apart from a
  // missing file.
  PREVIEW_NOT_CONFIGURED: {
    status: 404,
    message:
      'No preview converter is configured on this deployment, so Office files can only be downloaded. ' +
      'The host sets OS_STORAGE_PREVIEW_CONVERTER_URL (or the storage plugin\'s preview.converterUrl).',
  },
  PREVIEW_TYPE_UNSUPPORTED: {
    status: 415,
    message: 'This file type is not previewable. Previewable types: docx, xlsx, pptx, doc, xls, ppt.',
  },
  PREVIEW_SOURCE_TOO_LARGE: {
    status: 413,
    message:
      'This file is larger than the preview source cap (OS_STORAGE_PREVIEW_MAX_SOURCE_MB), or its size is not recorded ' +
      'and cannot be judged before reading, so it is not converted.',
  },
  PREVIEW_PASSWORD_PROTECTED: {
    status: 422,
    message: 'The converter needs a password to open this document, so it has no preview.',
  },
  PREVIEW_CONVERSION_FAILED: {
    status: 422,
    message: 'The converter could not turn this document into a PDF.',
  },
  PREVIEW_CONVERTER_BUSY: {
    status: 503,
    message: 'The preview converter is busy (it answered 503 or 429). Try again shortly.',
  },
  PREVIEW_CONVERTER_TIMEOUT: {
    status: 504,
    message: 'The conversion ran past the preview timeout (OS_STORAGE_PREVIEW_TIMEOUT_SECONDS).',
  },
  PREVIEW_CONVERTER_UNREACHABLE: {
    status: 502,
    message: 'The preview converter could not be reached, or answered a status that is not about the document. Try again later.',
  },
};

/** The refusal for a code. */
export function previewRefusal(code: PreviewRefusalCode): PreviewRefusal {
  return { ok: false, code, ...REFUSALS[code] };
}

const FAILURE_CODES: Record<ConversionFailure, PreviewRefusalCode> = {
  password_protected: 'PREVIEW_PASSWORD_PROTECTED',
  conversion_failed: 'PREVIEW_CONVERSION_FAILED',
  timeout: 'PREVIEW_CONVERTER_TIMEOUT',
  busy: 'PREVIEW_CONVERTER_BUSY',
  unreachable: 'PREVIEW_CONVERTER_UNREACHABLE',
};

/**
 * The failures that are the file's own and are recorded; the rest are the
 * converter's moment. A `timeout` is recorded only under the conditions in
 * "When a timeout is recorded" above.
 */
const RECORDED_FAILURES: ReadonlySet<ConversionFailure> = new Set(['password_protected', 'conversion_failed', 'timeout']);

/** The codes a `failed` record may be answered with. */
const RECORDABLE_CODES: ReadonlySet<string> = new Set([...RECORDED_FAILURES].map((f) => FAILURE_CODES[f]));

/** Read `sys_file.preview_state`: a JSON text (or an object, from a driver that parses it), else `null`. */
export function readPreviewState(raw: unknown): PreviewState | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.status !== 'ready' && v.status !== 'failed') return null;
  if (typeof v.converterVersion !== 'string') return null;
  if (v.status === 'failed' && (typeof v.reason !== 'string' || !RECORDABLE_CODES.has(v.reason))) return null;
  return {
    status: v.status,
    ...(v.status === 'failed' ? { reason: v.reason as PreviewRefusalCode } : {}),
    converterVersion: v.converterVersion,
    at: typeof v.at === 'string' ? v.at : '',
    ...(v.status === 'ready' && truncationOf(v.truncation) ? { truncation: truncationOf(v.truncation)! } : {}),
  };
}

/** A recorded truncation: both limits whole positive numbers, else none. */
function truncationOf(raw: unknown): PreviewTruncation | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;
  return ok(t.maxSheetRows) && ok(t.maxWorkbookRows) ? { maxSheetRows: t.maxSheetRows, maxWorkbookRows: t.maxWorkbookRows } : undefined;
}

// ── Process-wide bounds ──────────────────────────────────────────────────────

let inFlight = 0;
const waiting: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  if (inFlight < MAX_CONVERSIONS_IN_FLIGHT) {
    inFlight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function releaseSlot(): void {
  const next = waiting.shift();
  if (next) next(); // the slot passes straight to the next waiter
  else inFlight -= 1;
}

/**
 * The converter requests this process has open, and how many it has sent:
 * whether a conversion ran alone is read from these (see "When a timeout is
 * recorded" above).
 */
let converterRequestsOpen = 0;
let converterRequestsSent = 0;

/** One conversion, and whether no other conversion from this process overlapped it at any moment. */
async function convertAlone(
  c: ResolvedPreviewConverter,
  source: Buffer,
  type: PreviewableType,
  fetchImpl: PreviewFetch | undefined,
): Promise<{ converted: ConversionOutcome; alone: boolean }> {
  const othersOpen = converterRequestsOpen;
  converterRequestsOpen += 1;
  const sentAs = ++converterRequestsSent;
  try {
    const converted = await convertToPdf(c, source, type, fetchImpl);
    // Alone: nothing else open when it was sent, and nothing sent since.
    return { converted, alone: othersOpen === 0 && converterRequestsSent === sentAs };
  } finally {
    converterRequestsOpen -= 1;
  }
}

/** How many files' first alone timeout one door remembers; the oldest is forgotten first. */
const ALONE_TIMEOUTS_REMEMBERED = 1000;

/** Shared conversions, per storage service, by derived key. */
const sharedByStorage = new WeakMap<object, Map<string, Promise<PreviewAnswer>>>();

function sharedFor(storage: IStorageService): Map<string, Promise<PreviewAnswer>> {
  let map = sharedByStorage.get(storage);
  if (!map) {
    map = new Map();
    sharedByStorage.set(storage, map);
  }
  return map;
}

// ── The door ─────────────────────────────────────────────────────────────────

export interface PreviewDoorDeps {
  storage: IStorageService;
  store: StorageMetadataStore;
  converter: PreviewConverterResolution;
  logger?: { info(msg: string): void; warn(msg: string): void };
  /** Injected by tests; the global `fetch` otherwise. */
  fetchImpl?: PreviewFetch;
}

export interface PreviewDoor {
  /** Whether a converter is configured; `false` ⇒ every request is answered "not configured". */
  readonly configured: boolean;
  /** The derived PDF of `file` — found, or made now — or why there is none. The caller has already been admitted. */
  prepare(file: FileRecord): Promise<PreviewAnswer>;
}

export function createPreviewDoor(deps: PreviewDoorDeps): PreviewDoor {
  const { storage, store, logger } = deps;
  const converter: ResolvedPreviewConverter | null =
    deps.converter.state === 'configured' ? deps.converter.resolved : null;
  const fetchImpl = deps.fetchImpl;

  /** Files whose last attempt was an alone timeout not yet recorded, with the converter version it ran on. */
  const aloneTimeouts = new Map<string, string>();

  let version: { value: string; readAt: number } | null = null;
  const currentVersion = async (c: ResolvedPreviewConverter): Promise<string> => {
    const now = Date.now();
    if (version && now - version.readAt < VERSION_TTL_MS) return version.value;
    const value = await readConverterVersion(c, fetchImpl);
    version = { value, readAt: now };
    return value;
  };

  const record = async (file: FileRecord, state: PreviewState): Promise<void> => {
    try {
      await store.updateFile(
        file.id,
        { preview_state: JSON.stringify(state) },
        { organizationId: file.organization_id ?? null },
      );
    } catch (err) {
      // Functional, not durability: the PDF (if any) is stored, and the next
      // request simply asks the converter again.
      logger?.warn(
        `[storage] preview: the outcome for file ${file.id} could not be recorded on sys_file ` +
          `(${(err as Error)?.message ?? err}); the next preview request converts it again.`,
      );
    }
  };

  const produce = async (file: FileRecord, c: ResolvedPreviewConverter): Promise<PreviewAnswer> => {
    const type = previewableTypeOf(file)!;
    const key = previewDerivedKey(file.id);
    const converterVersion = await currentVersion(c);
    const state = readPreviewState(file.preview_state);
    if (state && state.converterVersion === converterVersion) {
      if (state.status === 'failed') return previewRefusal(state.reason!);
      if (await storage.exists(key)) return { ok: true, key, ...(state.truncation ? { truncation: state.truncation } : {}) };
    }

    await acquireSlot();
    const started = Date.now();
    let sourceSize = Number(file.size);
    let outcome = 'unknown';
    let cutNote = '';
    try {
      const source = await storage.download(file.key);
      sourceSize = source.length;
      if (source.length > c.maxSourceBytes) {
        outcome = 'refused: source too large';
        return previewRefusal('PREVIEW_SOURCE_TOO_LARGE');
      }
      // objectstack#42573 — an .xlsx goes to the converter cut to its first rows;
      // the original is sent whenever the cut does not apply or does not understand it.
      let toConvert = source;
      let truncation: PreviewTruncation | undefined;
      if (type.ext === 'xlsx') {
        const cut = await cutXlsxForPreview(source, { maxSheetRows: c.maxSheetRows, maxWorkbookRows: c.maxWorkbookRows });
        toConvert = cut.bytes;
        if (cut.cut) truncation = { maxSheetRows: c.maxSheetRows, maxWorkbookRows: c.maxWorkbookRows };
        if (cut.fallback) cutNote = `, sheets not cut (${cut.fallback})`;
        else if (cut.cut) cutNote = `, ${cut.sheetsCut} sheet(s) cut to ${cut.bytes.length} bytes`;
      }
      const { converted, alone } = await convertAlone(c, toConvert, type, fetchImpl);
      if (!converted.ok && converted.failure === 'timeout') {
        const code = FAILURE_CODES.timeout;
        if (!alone) {
          // It may have waited behind this process's other conversion.
          outcome = `failed: timeout (${converted.detail}), beside another conversion: not recorded`;
          return previewRefusal(code);
        }
        if (aloneTimeouts.get(file.id) !== converterVersion) {
          aloneTimeouts.delete(file.id);
          aloneTimeouts.set(file.id, converterVersion);
          if (aloneTimeouts.size > ALONE_TIMEOUTS_REMEMBERED) {
            aloneTimeouts.delete(aloneTimeouts.keys().next().value as string);
          }
          outcome = `failed: timeout (${converted.detail}), alone, first: not recorded`;
          return previewRefusal(code);
        }
        aloneTimeouts.delete(file.id);
        outcome = `failed: timeout (${converted.detail}), alone, second in a row: recorded`;
        await record(file, { status: 'failed', reason: code, converterVersion, at: new Date().toISOString() });
        return previewRefusal(code);
      }
      aloneTimeouts.delete(file.id);
      if (!converted.ok) {
        outcome = `failed: ${converted.failure} (${converted.detail})`;
        const code = FAILURE_CODES[converted.failure];
        if (RECORDED_FAILURES.has(converted.failure)) {
          await record(file, { status: 'failed', reason: code, converterVersion, at: new Date().toISOString() });
        }
        return previewRefusal(code);
      }
      await storage.upload(key, converted.pdf, { contentType: 'application/pdf' });
      outcome = `ready (${converted.pdf.length} bytes)`;
      await record(file, { status: 'ready', converterVersion, at: new Date().toISOString(), ...(truncation ? { truncation } : {}) });
      return { ok: true, key, ...(truncation ? { truncation } : {}) };
    } catch (err) {
      outcome = 'error';
      throw err;
    } finally {
      releaseSlot();
      logger?.info(
        `[storage] preview conversion: file ${file.id}, source ${Number.isFinite(sourceSize) ? sourceSize : '?'} bytes, ` +
          `${Date.now() - started} ms, ${outcome}${cutNote}`,
      );
    }
  };

  return {
    configured: converter !== null,
    async prepare(file: FileRecord): Promise<PreviewAnswer> {
      if (!converter) return previewRefusal('PREVIEW_NOT_CONFIGURED');
      if (!previewableTypeOf(file)) return previewRefusal('PREVIEW_TYPE_UNSUPPORTED');
      const size = Number(file.size);
      // An unrecorded size cannot be judged before reading, so it is not read.
      if (!Number.isFinite(size) || size < 0 || size > converter.maxSourceBytes) {
        return previewRefusal('PREVIEW_SOURCE_TOO_LARGE');
      }
      const shared = sharedFor(storage);
      const key = previewDerivedKey(file.id);
      const pending = shared.get(key);
      if (pending) return pending;
      const run = produce(file, converter).finally(() => shared.delete(key));
      shared.set(key, run);
      return run;
    },
  };
}
