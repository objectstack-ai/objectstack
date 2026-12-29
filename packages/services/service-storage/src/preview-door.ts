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
 * ## A request never waits for a conversion (objectstack#42570)
 *
 * With no usable copy, {@link PreviewDoor.prepare} starts the conversion as a
 * task in this process, not awaited, and answers `generating`; the client asks
 * again after `retryAfterSeconds` until the copy is stored or a refusal comes
 * back, and gives up after `giveUpAfterSeconds`. Every answer a request gives
 * comes from what is already known: this process's tasks and remembered
 * outcomes, the state on the source row, and the last converter version read.
 *
 * A finished task's outcome is remembered in this process for
 * {@link OUTCOME_REMEMBERED_MS}. Without that, an outcome that is not recorded
 * on the row (a busy or unreachable converter, an unrecorded timeout, a thrown
 * error, a `ready` record that could not be written) would make every poll
 * start another conversion.
 *
 * ## The state on the source row
 *
 * `sys_file.preview_state` — storage-owned and read-only, a JSON text of
 * {@link PreviewState}. `generating` is stamped when a conversion starts (a
 * task still waiting for its turn holds no bytes and stamps nothing), so a
 * request that lands on another process starts nothing while it is younger than
 * the timeout plus {@link ABANDON_MARGIN_MS}. An older one was abandoned (its
 * process died) and the next request starts again. An outcome that is not
 * recorded puts back what the stamp replaced.
 *
 * A permanent failure (a password, a document the
 * converter refuses or answers with non-PDF bytes, a conversion that runs past
 * the timeout) is recorded and answered from the record on the next request,
 * so a file that always fails does not occupy the converter every time it is
 * opened. Only failures that are the document's own are recorded: a 400 or a
 * 500 from the converter, a non-PDF answer, bytes that are not an Office
 * document (found before anything is sent), and this side's own timeout under
 * the conditions below. A converter that is busy (its 503) or unreachable is
 * NOT recorded: that is the converter's state at this moment, not the file's,
 * and recording it would leave a good file unpreviewable until the converter
 * is upgraded. The same holds for a used-up allowance (its 402).
 *
 * A `ready` or `failed` record holds for the recipe it was made with
 * ({@link previewRecipe}: the converter version and the limits in force). A
 * record of another recipe allows one new attempt. The version is judged by
 * the last one this process read and refreshed beside the request; until one
 * has been read, a record is judged by the limits alone.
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
 * per process and at most {@link MAX_CONVERSIONS_WAITING} wait, past which a
 * request is answered `PREVIEW_CONVERTER_BUSY`. No distributed lock: the key is
 * fixed, so two processes that start on one file at the same instant write the
 * same object.
 *
 * ## Logging
 *
 * One line per conversion: file id, source size, duration, outcome. Never the
 * file name, any content, or the converter's address.
 */

import type { IStorageService } from '@objectstack/spec/contracts';
import { deletePreviewCopy } from './file-byte-delete.js';
import type { FileRecord, StorageMetadataStore } from './metadata-store.js';
import {
  convertToPdf,
  looksLikeOfficeFile,
  PREVIEWABLE_EXTENSIONS,
  previewableTypeOf,
  previewRecipe,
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
  /** `generating`: a conversion started at `at` and has not finished (objectstack#42570). */
  status: 'generating' | 'ready' | 'failed';
  /** The refusal code a `failed` record is answered with. */
  reason?: PreviewRefusalCode;
  /** The converter version that produced this outcome (`GET /version`), or `'unknown'`. */
  converterVersion: string;
  /** The recipe this outcome holds for ({@link previewRecipe}); a record without one holds for none. */
  recipe?: string;
  /** When the outcome was recorded, or the conversion started (ISO 8601). */
  at: string;
  /** objectstack#42573 — on a `ready` record of an OOXML workbook (`.xlsx`, `.xlsm`, `.xltx`): the copy converted held only these rows. */
  truncation?: PreviewTruncation;
}

/**
 * objectstack#42573 — what the derived PDF of an OOXML workbook leaves out: it was
 * converted from a copy holding at most `maxSheetRows` rows of each sheet and
 * `maxWorkbookRows` in all. Present only when some sheet lost rows.
 */
export interface PreviewTruncation {
  maxSheetRows: number;
  maxWorkbookRows: number;
}

/** Conversions allowed in flight at once in one process. */
export const MAX_CONVERSIONS_IN_FLIGHT = 2;

/** Conversions allowed to wait for a turn in one process; past it a request is answered busy. */
export const MAX_CONVERSIONS_WAITING = 20;

/**
 * Added to the conversion timeout for the work around it (reading the source,
 * cutting it, storing the PDF): how long a `generating` stamp is believed, and
 * how long a client is told to keep asking.
 */
export const ABANDON_MARGIN_MS = 15_000;

/** How long after a `generating` answer a client asks again, in seconds. */
export const RETRY_AFTER_SECONDS = 2;

/** How long a finished conversion's outcome is answered from memory; longer than the gap between two polls. */
export const OUTCOME_REMEMBERED_MS = 10_000;

/** How many files' outcomes one door remembers; the oldest is forgotten first. */
const OUTCOMES_REMEMBERED = 1000;

/** How long a read of the converter's version is reused, in milliseconds. */
const VERSION_TTL_MS = 5 * 60 * 1000;
/** How long after a failed read the version is asked for again, in milliseconds. */
const VERSION_RETRY_MS = 30_000;

/** A refusal, in the door's terms. */
export interface PreviewRefusal {
  ok: false;
  status: number;
  code: PreviewRefusalCode;
  message: string;
}

/** The copy is stored: its key, and what it leaves out. */
export interface PreviewReady {
  ok: true;
  status: 'ready';
  key: string;
  truncation?: PreviewTruncation;
}

/** The copy is being made: when to ask again, and when to stop asking. */
export interface PreviewGenerating {
  ok: true;
  status: 'generating';
  retryAfterSeconds: number;
  giveUpAfterSeconds: number;
}

/** The door's answer: the derived PDF's key, that it is being made, or why there is none. */
export type PreviewAnswer = PreviewReady | PreviewGenerating | PreviewRefusal;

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
    message: `This file type is not previewable. Previewable types: ${PREVIEWABLE_EXTENSIONS.join(', ')}.`,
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
    message:
      'The preview converter is busy (it answered 503 or 429, or too many conversions are waiting here). Try again shortly.',
  },
  // Not a 402 or a 429: those are the converter's words to this server. The
  // person cannot pay or wait a moment here; the download is what is left.
  PREVIEW_LIMIT_REACHED: {
    status: 403,
    message:
      'The converter refused the conversion because this deployment has used up its preview allowance for the month (it answered 402). ' +
      'Files that already have a preview still open.',
  },
  PREVIEW_CONVERTER_TIMEOUT: {
    status: 504,
    message: 'The conversion ran past the preview timeout (OS_STORAGE_PREVIEW_TIMEOUT_SECONDS).',
  },
  PREVIEW_CONVERTER_UNREACHABLE: {
    status: 502,
    message: 'The preview converter could not be reached, or answered a status that is not about the document. Try again later.',
  },
  // Not a 5xx: a conversion in progress is the normal path, and a 5xx would
  // write a server-fault line on every request made while it runs.
  PREVIEW_GENERATING: {
    status: 409,
    message:
      'The PDF copy is being generated, so there is no link to redirect to yet. Ask again after the Retry-After seconds, ' +
      'or read GET …/preview/url, which answers this as a success.',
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
  limit_reached: 'PREVIEW_LIMIT_REACHED',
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
  if (v.status !== 'generating' && v.status !== 'ready' && v.status !== 'failed') return null;
  if (typeof v.converterVersion !== 'string') return null;
  if (v.status === 'failed' && (typeof v.reason !== 'string' || !RECORDABLE_CODES.has(v.reason))) return null;
  return {
    status: v.status,
    ...(v.status === 'failed' ? { reason: v.reason as PreviewRefusalCode } : {}),
    converterVersion: v.converterVersion,
    ...(typeof v.recipe === 'string' ? { recipe: v.recipe } : {}),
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

/** Tasks started that do not hold a slot yet, counted from the request that started them. */
let tasksWaiting = 0;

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

/** Files with a conversion running or waiting, per storage service, by derived key. */
const runningByStorage = new WeakMap<object, Set<string>>();

function runningFor(storage: IStorageService): Set<string> {
  let set = runningByStorage.get(storage);
  if (!set) {
    set = new Set();
    runningByStorage.set(storage, set);
  }
  return set;
}

/** How a task ended: an answer, or the error it threw (answered as the route answers any thrown error). */
type TaskOutcome = { answer: PreviewReady | PreviewRefusal } | { error: unknown };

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
  /**
   * The derived PDF of `file`, that it is being made (started now, when nothing
   * is making it), or why there is none. Never waits for a conversion. The
   * caller has already been admitted. Throws what the last attempt threw while
   * that outcome is remembered.
   */
  prepare(file: FileRecord): Promise<PreviewAnswer>;
}

export function createPreviewDoor(deps: PreviewDoorDeps): PreviewDoor {
  const { storage, store, logger } = deps;
  const converter: ResolvedPreviewConverter | null =
    deps.converter.state === 'configured' ? deps.converter.resolved : null;
  const fetchImpl = deps.fetchImpl;

  /** Files whose last attempt was an alone timeout not yet recorded, with the converter version it ran on. */
  const aloneTimeouts = new Map<string, string>();

  /** The last version read, kept through a failed read. */
  let knownVersion: string | null = null;
  let versionDueAt = 0;
  let versionRead: Promise<void> | null = null;
  /** Read the version when it is due; one read at a time. Never rejects: the read answers `'unknown'` instead. */
  const refreshVersion = (c: ResolvedPreviewConverter): Promise<void> => {
    if (versionRead) return versionRead;
    if (Date.now() < versionDueAt) return Promise.resolve();
    versionRead = readConverterVersion(c, fetchImpl).then((value) => {
      if (value !== 'unknown') knownVersion = value;
      versionDueAt = Date.now() + (value === 'unknown' ? VERSION_RETRY_MS : VERSION_TTL_MS);
      versionRead = null;
    });
    return versionRead;
  };

  const remembered = new Map<string, { outcome: TaskOutcome; until: number }>();
  const remember = (key: string, outcome: TaskOutcome): void => {
    remembered.delete(key);
    remembered.set(key, { outcome, until: Date.now() + OUTCOME_REMEMBERED_MS });
    if (remembered.size > OUTCOMES_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
  };
  const recall = (key: string): TaskOutcome | null => {
    const entry = remembered.get(key);
    if (!entry) return null;
    if (Date.now() < entry.until) return entry.outcome;
    remembered.delete(key);
    return null;
  };

  /** Write `preview_state`. `'gone'`: the source row is no longer there. */
  const write = async (file: FileRecord, value: string | null): Promise<'written' | 'gone' | 'failed'> => {
    try {
      const row = await store.updateFile(file.id, { preview_state: value }, { organizationId: file.organization_id ?? null });
      return row ? 'written' : 'gone';
    } catch (err) {
      // Functional, not durability: the PDF (if any) is stored, and a request
      // after the remembered window asks the converter again.
      logger?.warn(
        `[storage] preview: the state of file ${file.id} could not be written on sys_file ` +
          `(${(err as Error)?.message ?? err}); a later preview request may convert it again.`,
      );
      return 'failed';
    }
  };

  /** What the source row already answers, or `null` when a conversion is due. */
  const answerFromRow = async (
    file: FileRecord,
    c: ResolvedPreviewConverter,
    type: PreviewableType,
    key: string,
  ): Promise<PreviewAnswer | null> => {
    const state = readPreviewState(file.preview_state);
    if (!state) return null;
    if (state.status === 'generating') {
      const age = Date.now() - Date.parse(state.at);
      // A stamp far in the future is another machine's wrong clock, not a running conversion.
      return Math.abs(age) < c.timeoutMs + ABANDON_MARGIN_MS ? generating(c) : null;
    }
    if (state.recipe !== previewRecipe(c, type, state.converterVersion)) return null;
    if (knownVersion !== null && state.converterVersion !== knownVersion) return null;
    if (state.status === 'failed') return previewRefusal(state.reason!);
    if (!(await storage.exists(key))) return null;
    return { ok: true, status: 'ready', key, ...(state.truncation ? { truncation: state.truncation } : {}) };
  };

  const generating = (c: ResolvedPreviewConverter): PreviewGenerating => ({
    ok: true,
    status: 'generating',
    retryAfterSeconds: RETRY_AFTER_SECONDS,
    giveUpAfterSeconds: Math.ceil((c.timeoutMs + ABANDON_MARGIN_MS) / 1000),
  });

  /** One conversion, holding a slot: its answer, and whether the row now carries it. */
  const convert = async (
    file: FileRecord,
    c: ResolvedPreviewConverter,
    type: PreviewableType,
    key: string,
    converterVersion: string,
  ): Promise<{ answer: PreviewReady | PreviewRefusal; recorded: boolean }> => {
    const recipe = previewRecipe(c, type, converterVersion);
    const started = Date.now();
    let sourceSize = Number(file.size);
    let outcome = 'unknown';
    let cutNote = '';
    const refuse = async (code: PreviewRefusalCode, recorded: boolean) => {
      if (recorded) {
        const state: PreviewState = { status: 'failed', reason: code, converterVersion, recipe, at: new Date().toISOString() };
        recorded = (await write(file, JSON.stringify(state))) === 'written';
      }
      return { answer: previewRefusal(code), recorded };
    };
    try {
      const source = await storage.download(file.key);
      sourceSize = source.length;
      if (source.length > c.maxSourceBytes) {
        outcome = 'refused: source too large';
        return await refuse('PREVIEW_SOURCE_TOO_LARGE', false);
      }
      // objectstack#46959 — the converter would print bytes it does not know as text.
      if (!looksLikeOfficeFile(source, type)) {
        outcome = 'failed: not an Office file, nothing sent';
        return await refuse('PREVIEW_CONVERSION_FAILED', true);
      }
      // objectstack#42573 — an OOXML workbook (.xlsx, .xlsm, .xltx) goes to the converter cut to its first rows;
      // the original is sent whenever the cut does not apply or does not understand it.
      let toConvert = source;
      let truncation: PreviewTruncation | undefined;
      if (type.cutRows) {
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
          return await refuse(code, false);
        }
        if (aloneTimeouts.get(file.id) !== converterVersion) {
          aloneTimeouts.delete(file.id);
          aloneTimeouts.set(file.id, converterVersion);
          if (aloneTimeouts.size > ALONE_TIMEOUTS_REMEMBERED) {
            aloneTimeouts.delete(aloneTimeouts.keys().next().value as string);
          }
          outcome = `failed: timeout (${converted.detail}), alone, first: not recorded`;
          return await refuse(code, false);
        }
        aloneTimeouts.delete(file.id);
        outcome = `failed: timeout (${converted.detail}), alone, second in a row: recorded`;
        return await refuse(code, true);
      }
      aloneTimeouts.delete(file.id);
      if (!converted.ok) {
        outcome = `failed: ${converted.failure} (${converted.detail})`;
        return await refuse(FAILURE_CODES[converted.failure], RECORDED_FAILURES.has(converted.failure));
      }
      await storage.upload(key, converted.pdf, { contentType: 'application/pdf' });
      outcome = `ready (${converted.pdf.length} bytes)`;
      const state: PreviewState = {
        status: 'ready',
        converterVersion,
        recipe,
        at: new Date().toISOString(),
        ...(truncation ? { truncation } : {}),
      };
      const written = await write(file, JSON.stringify(state));
      if (written === 'gone') {
        // The source was deleted while this ran, and its copy with it: the one
        // just stored has no source to go with later, so it goes now.
        outcome += ', source deleted meanwhile: copy deleted';
        await deletePreviewCopy(storage, file.id, { warn: (message) => logger?.warn(message) });
      }
      return {
        answer: { ok: true, status: 'ready', key, ...(truncation ? { truncation } : {}) },
        recorded: written !== 'failed',
      };
    } catch (err) {
      // Its kind alone: a storage error's message can name the file's key.
      outcome = `error (${(err as { code?: string } | null)?.code ?? (err as Error | null)?.name ?? 'unknown'})`;
      throw err;
    } finally {
      logger?.info(
        `[storage] preview conversion: file ${file.id}, source ${Number.isFinite(sourceSize) ? sourceSize : '?'} bytes, ` +
          `${Date.now() - started} ms, ${outcome}${cutNote}`,
      );
    }
  };

  /**
   * One file's conversion, from its place in the queue to its outcome. The row
   * is read again once it is this file's turn: it may have waited a while, and
   * another process may have made the copy, or the source may be gone.
   */
  const run = async (fileId: string, c: ResolvedPreviewConverter, type: PreviewableType, key: string): Promise<TaskOutcome | null> => {
    try {
      await acquireSlot();
    } finally {
      tasksWaiting -= 1;
    }
    try {
      await refreshVersion(c);
      const file = await store.getFile(fileId);
      if (!file) return null;
      const settled = await answerFromRow(file, c, type, key);
      if (settled) return settled.ok && settled.status === 'generating' ? null : { answer: settled };

      const converterVersion = knownVersion ?? 'unknown';
      const before = readPreviewState(file.preview_state);
      const stamp: PreviewState = {
        status: 'generating',
        converterVersion,
        recipe: previewRecipe(c, type, converterVersion),
        at: new Date().toISOString(),
      };
      const stamped = (await write(file, JSON.stringify(stamp))) === 'written';
      let recorded = false;
      try {
        const done = await convert(file, c, type, key, converterVersion);
        recorded = done.recorded;
        return { answer: done.answer };
      } finally {
        if (stamped && !recorded) {
          await write(file, before && before.status !== 'generating' ? JSON.stringify(before) : null);
        }
      }
    } finally {
      releaseSlot();
    }
  };

  return {
    configured: converter !== null,
    async prepare(file: FileRecord): Promise<PreviewAnswer> {
      if (!converter) return previewRefusal('PREVIEW_NOT_CONFIGURED');
      const type = previewableTypeOf(file);
      if (!type) return previewRefusal('PREVIEW_TYPE_UNSUPPORTED');
      const size = Number(file.size);
      // An unrecorded size cannot be judged before reading, so it is not read.
      if (!Number.isFinite(size) || size < 0 || size > converter.maxSourceBytes) {
        return previewRefusal('PREVIEW_SOURCE_TOO_LARGE');
      }
      // Beside the request, never awaited by it: a slow converter would hold it.
      void refreshVersion(converter);

      const key = previewDerivedKey(file.id);
      const running = runningFor(storage);
      if (running.has(key)) return generating(converter);
      const outcome = recall(key);
      if (outcome) {
        if ('error' in outcome) throw outcome.error;
        if (!outcome.answer.ok || (await storage.exists(key))) return outcome.answer;
        remembered.delete(key);
      }
      const settled = await answerFromRow(file, converter, type, key);
      if (settled) return settled;

      // From here to `running.add` nothing is awaited, so of the requests that
      // got this far together one starts the conversion.
      if (running.has(key)) return generating(converter);
      if (tasksWaiting >= MAX_CONVERSIONS_WAITING) return previewRefusal('PREVIEW_CONVERTER_BUSY');
      tasksWaiting += 1;
      running.add(key);
      void run(file.id, converter, type, key)
        .catch((error: unknown): TaskOutcome => ({ error }))
        .then((ended) => {
          if (ended) remember(key, ended);
          running.delete(key);
        });
      return generating(converter);
    },
  };
}
