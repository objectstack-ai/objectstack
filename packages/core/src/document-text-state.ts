// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Worker } from 'node:worker_threads';

import type { ReadFileExtractionLimits } from './document-text-extract.js';
import type { ExtractionWorkerEntry } from './document-text-pool.js';

/**
 * The document extractor's process-wide state, held once per process however
 * many copies of this package the process loaded.
 *
 * The cap on extractions in flight is one number for the whole process,
 * whoever asks: the MCP `read_file` tool and an AI service may reach the
 * extractor through different copies of `@objectstack/core` (an ESM `import`
 * and a CJS `require` of `@objectstack/core/document-text` each load their own
 * module, and a host can install two versions). Module-level variables would
 * give each copy its own count, bounds and pool, so N copies would admit N
 * times the cap. The state lives instead under a registered symbol on
 * `globalThis` (`Symbol.for` returns the same symbol in every copy), the way
 * `security/credential-use-client.ts` shares its scope storage.
 *
 * Bump the key's suffix whenever this shape or the pool's worker protocol
 * (`ExtractionWorkerRequest` / `ExtractionWorkerMessage`) changes, so a copy
 * never reads state or hands a job to a worker of a shape it does not know;
 * copies on different suffixes then keep separate state, as before this
 * module.
 *
 * A worker thread has its own `globalThis`, so a pool worker never shares
 * (or counts against) the request threads' state.
 */
export interface DocumentTextState {
  /** The bounds fixed by `configureReadFileExtraction`, or read on the first extraction. */
  limits: ReadFileExtractionLimits | undefined;
  /** PDF and Word extractions running now, process-wide. */
  inFlight: number;
  /** The worker entry a host pointed the pool at, if any. */
  entryOverride: ExtractionWorkerEntry | undefined;
  /** Why no worker can start here, once recorded (and warned) the first time. */
  unavailableReason: string | undefined;
  /** Started workers waiting for the next job. */
  idle: Worker[];
  /** Workers started since the pool was last reset. */
  started: number;
}

const STATE_KEY: unique symbol = Symbol.for('objectstack.core.documentText.state.v1');

/** Marks a `ReadFileExtractionBusyError` from any copy, for its `instanceof`. */
export const BUSY_ERROR_BRAND: unique symbol = Symbol.for('objectstack.core.documentText.busyError');

export const documentTextState: DocumentTextState = ((globalThis as Record<symbol, unknown>)[STATE_KEY] ??= {
  limits: undefined,
  inFlight: 0,
  entryOverride: undefined,
  unavailableReason: undefined,
  idle: [],
  started: 0,
} satisfies DocumentTextState) as DocumentTextState;
