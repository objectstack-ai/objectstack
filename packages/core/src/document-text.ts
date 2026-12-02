// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/core/document-text`: the words of a file's bytes, read under
 * fixed caps and two host bounds. One extractor for every caller in the
 * process: the MCP `read_file` tool (`@objectstack/mcp`, which renders this
 * answer beside the file's facts and a download link) and any AI service that
 * hands a model a document's text instead of the document itself. Node-only,
 * like `@objectstack/core/egress`, and kept off the main entry, so a host that
 * never reads a document never loads `unpdf`.
 *
 * Every caller in one process shares the same bounds, the same worker pool and
 * the same count of extractions in flight: the cap is one process-wide number,
 * whoever asks, and through whichever copy of this package (an ESM and a CJS
 * load, or two installed versions, share one state: `document-text-state.ts`). The names keep the `READ_FILE_` prefix of the two host
 * variables that set the bounds (`OS_MCP_READ_FILE_*`), which `read_file`
 * shipped first.
 *
 * ## The caps, each a named constant
 *
 *  - {@link READ_FILE_TEXT_MAX_CHARS}: the most characters of text one answer
 *    carries; past it the text is cut and the answer says so.
 *  - {@link READ_FILE_PDF_MAX_PAGES}: the most PDF pages read.
 *  - {@link READ_FILE_DOCX_XML_MAX_BYTES}: the most bytes a `.docx` body may
 *    inflate to (a compressed body can expand far past its stored size).
 *  - {@link READ_FILE_IMAGE_MAX_BYTES}: the largest image answered as an image.
 *
 * How many bytes a caller reads at all is the caller's cap (`read_file`'s is
 * its own `READ_FILE_MAX_BYTES`, 10 MiB); every extractor here runs on the
 * bytes it is handed.
 *
 * ## The extractors
 *
 *  - Text (`text/*`, JSON, XML, CSV, Markdown, YAML, SVG): decoded as UTF-8.
 *  - Images (PNG, JPEG, GIF, WebP): answered as the image itself, base64, up to
 *    {@link READ_FILE_IMAGE_MAX_BYTES}.
 *  - PDF: `unpdf` 1.9.1 (pdf.js), loaded by dynamic import on the first PDF
 *    read, with pdf.js's `eval` path off (`isEvalSupported: false`) and its
 *    console output off. A file pdf.js cannot open answers a sentence, never a
 *    throw.
 *  - Word (`.docx`): the ZIP's `word/document.xml`, inflated with `node:zlib`
 *    under {@link READ_FILE_DOCX_XML_MAX_BYTES}, its paragraphs as lines.
 *
 * Anything else answers `{ kind: 'none' }` with a sentence saying it has no
 * text to read. The sentences were written for `read_file`: they name that
 * tool and the download link it answers beside them.
 *
 * ## Off the request thread, under two host bounds (ADR-0102 D1)
 *
 * PDF and Word extraction runs on a bounded `worker_threads` pool
 * (`document-text-pool.ts`, entry `document-text-worker.ts`), so the request
 * thread keeps serving every other request while a file is read. Two
 * host-configured bounds keep one caller's files from holding the process:
 *
 *  - a CPU-time budget per extraction ({@link READ_FILE_CPU_BUDGET_MS_ENV},
 *    default {@link READ_FILE_CPU_BUDGET_MS_DEFAULT}), checked between PDF
 *    pages and between Word paragraphs, never mid-page. In a worker it is the
 *    worker thread's own CPU time; in-process it is process CPU time
 *    (`process.cpuUsage()` deltas), which charges an extraction for work
 *    interleaved with it, so the error is to stop early, never late. Out of
 *    budget, the answer is the text read so far, `truncated: true`, and a note
 *    naming the budget. A worker that does not reach a checkpoint within
 *    {@link READ_FILE_WALL_CEILING_MULTIPLE} budgets of wall time is
 *    terminated and replaced, and the answer is the same shape over the pages
 *    it had already sent back.
 *  - a process-wide cap on extractions in flight
 *    ({@link READ_FILE_MAX_CONCURRENT_ENV}, default
 *    {@link READ_FILE_MAX_CONCURRENT_DEFAULT}), which is also the pool's size.
 *    Over it, the call is refused on the request thread at once, before any
 *    worker is touched, never queued: {@link ReadFileExtractionBusyError}, a
 *    retryable `SERVICE_UNAVAILABLE`.
 *
 * A host where the worker cannot start (one that bundled this package into a
 * single file, so the worker entry is not beside it) extracts in-process under
 * the same two bounds, said once at `warn` with the reason; such a host can
 * point the pool at the worker entry it ships with
 * {@link configureExtractionWorkerEntry}.
 *
 * Both bounds are read once ({@link configureReadFileExtraction}, which the
 * MCP plugin's `init` calls at boot; a process that never calls it reads them
 * on its first extraction), and a malformed value throws naming the variable,
 * never a bound that is silently off.
 */

export {
  READ_FILE_TEXT_MAX_CHARS,
  READ_FILE_PDF_MAX_PAGES,
  READ_FILE_DOCX_XML_MAX_BYTES,
  READ_FILE_IMAGE_MAX_BYTES,
  READ_FILE_CPU_BUDGET_MS_ENV,
  READ_FILE_MAX_CONCURRENT_ENV,
  READ_FILE_CPU_BUDGET_MS_DEFAULT,
  READ_FILE_MAX_CONCURRENT_DEFAULT,
  READ_FILE_WALL_CEILING_MULTIPLE,
  resolveReadFileExtractionLimits,
  configureReadFileExtraction,
  activeReadFileExtractionLimits,
  ReadFileExtractionBusyError,
  extractFileContent,
  type ReadFileExtractionLimits,
  type ExtractedContent,
} from './document-text-extract.js';

export { configureExtractionWorkerEntry, type ExtractionWorkerEntry } from './document-text-pool.js';
