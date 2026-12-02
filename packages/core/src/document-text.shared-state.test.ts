// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { extractionWorkerPoolStats } from './document-text-pool.js';

type DocumentText = typeof import('./document-text.js');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Two separate module copies of the public entry, as an ESM and a CJS load of the package would be. */
async function twoCopies(): Promise<[DocumentText, DocumentText]> {
  vi.resetModules();
  const first = await import('./document-text.js');
  vi.resetModules();
  const second = await import('./document-text.js');
  return [first, second];
}

/**
 * [#39008] The extractor's process-wide state (the bounds, the count of
 * extractions in flight, the worker pool) is one per process, not one per
 * module copy: an ESM `import` and a CJS `require` of
 * `@objectstack/core/document-text` (or two installed versions) are two
 * copies, and per-copy state would admit the cap once per copy.
 */
describe('every copy of @objectstack/core/document-text in one process shares one state', () => {
  afterEach(async () => {
    const [copy] = await twoCopies();
    copy.configureReadFileExtraction({
      cpuBudgetMs: copy.READ_FILE_CPU_BUDGET_MS_DEFAULT,
      maxConcurrent: copy.READ_FILE_MAX_CONCURRENT_DEFAULT,
    });
    copy.configureExtractionWorkerEntry(undefined);
    vi.restoreAllMocks();
  });

  it('the copies are distinct modules (the premise of the rest)', async () => {
    const [first, second] = await twoCopies();
    expect(first.extractFileContent).not.toBe(second.extractFileContent);
    expect(first.ReadFileExtractionBusyError).not.toBe(second.ReadFileExtractionBusyError);
  });

  it('bounds fixed through one copy are the bounds every copy runs under', async () => {
    const [first, second] = await twoCopies();
    first.configureReadFileExtraction({ cpuBudgetMs: 750, maxConcurrent: 3 });
    expect(second.activeReadFileExtractionLimits()).toEqual({ cpuBudgetMs: 750, maxConcurrent: 3 });
  });

  it('an extraction in flight through one copy counts against the cap of every copy', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [first, second] = await twoCopies();
    first.configureReadFileExtraction({ cpuBudgetMs: 2000, maxConcurrent: 1 });

    // The slot is taken synchronously, before the extraction's first await.
    const holding = first.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'a.docx');
    const refused = second.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'b.docx');

    const error = await refused.then(() => undefined, (err: unknown) => err);
    expect(error).toBeInstanceOf(second.ReadFileExtractionBusyError);
    expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, maxConcurrent: 1 });
    await expect(holding).resolves.toMatchObject({ kind: 'none' });

    // Released through the first copy, the slot is free for the second.
    await expect(second.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'c.docx')).resolves.toMatchObject({ kind: 'none' });
  });

  it("a busy refusal raised by one copy is an instance of every copy's class, and nothing else is", async () => {
    const [first, second] = await twoCopies();
    const refusal = new first.ReadFileExtractionBusyError(4, 2);
    expect(refusal).toBeInstanceOf(second.ReadFileExtractionBusyError);
    expect(refusal).toBeInstanceOf(first.ReadFileExtractionBusyError);
    expect(refusal).toBeInstanceOf(Error);
    expect(new Error('busy')).not.toBeInstanceOf(second.ReadFileExtractionBusyError);
    expect(Object.assign(new Error('x'), { code: 'SERVICE_UNAVAILABLE' })).not.toBeInstanceOf(second.ReadFileExtractionBusyError);
    expect(null).not.toBeInstanceOf(second.ReadFileExtractionBusyError);
  });

  it('a copy that cannot find its worker decides that for itself only, and still reads on an idle worker', { timeout: 60_000 }, async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [first, second] = await twoCopies();
    first.configureExtractionWorkerEntry(undefined);

    // Under vitest neither copy has a built worker beside it. The first copy
    // finds none and says so; that is its own verdict, so the second copy
    // looks for its own entry and says so too, instead of inheriting it.
    await expect(first.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'a.docx')).resolves.toMatchObject({ kind: 'none' });
    await expect(second.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'b.docx')).resolves.toMatchObject({ kind: 'none' });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(extractionWorkerPoolStats().started).toBe(0);

    // The second copy gets an entry (the worker's source through tsx) and
    // reads on a worker, which goes back to the shared idle list.
    second.configureExtractionWorkerEntry({
      url: new URL('./document-text-worker.ts', import.meta.url),
      execArgv: ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href],
    });
    await expect(second.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'c.docx')).resolves.toMatchObject({ kind: 'none' });
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 1 });

    // The first copy takes the idle worker rather than reading on the request
    // thread, and says nothing more.
    await expect(first.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'd.docx')).resolves.toMatchObject({ kind: 'none' });
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 1 });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

/**
 * [#39023] A copy's "cannot start" is its own, but the entry it was reached on
 * is shared: a reset through any copy (pointing the pool at an entry) makes
 * every copy look for a worker again, rather than one copy reading on the
 * request thread although the entry set through another would start for it.
 */
describe('pointing the pool at an entry through one copy forgets the "cannot start" of every copy', () => {
  afterEach(async () => {
    const [copy] = await twoCopies();
    copy.configureExtractionWorkerEntry(undefined);
    vi.restoreAllMocks();
  });

  it('a copy that found no worker starts one from the entry set through another copy', { timeout: 60_000 }, async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [first, second] = await twoCopies();
    first.configureExtractionWorkerEntry(undefined);
    await expect(first.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'a.docx')).resolves.toMatchObject({ kind: 'none' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(extractionWorkerPoolStats()).toEqual({ started: 0, idle: 0 });

    // No idle worker to borrow: the first copy reads on a worker only if its
    // own verdict was forgotten by the reset made through the second copy.
    second.configureExtractionWorkerEntry({
      url: new URL('./document-text-worker.ts', import.meta.url),
      execArgv: ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href],
    });
    await expect(first.extractFileContent(new Uint8Array([1, 2, 3]), DOCX, 'b.docx')).resolves.toMatchObject({ kind: 'none' });
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
