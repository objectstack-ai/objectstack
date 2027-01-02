// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

import {
  activeReadFileExtractionLimits,
  READ_FILE_CPU_BUDGET_MS_DEFAULT,
  READ_FILE_MAX_CONCURRENT_DEFAULT,
  ReadFileExtractionBusyError,
  configureExtractionWorkerEntry,
  configureReadFileExtraction,
  extractFileContent,
  type ExtractedContent,
  type ExtractionWorkerEntry,
} from './document-text.js';
import { extractionWorkerPoolStats, type ExtractionWorkerMessage } from './document-text-pool.js';
import { documentTextState } from './document-text-state.js';

/**
 * [#31828] The shared document extractor (`@objectstack/core/document-text`)
 * read on its worker pool: the request thread keeps running while a heavy PDF
 * is read; a worker past its wall-clock ceiling is terminated, the pages it
 * sent back are the answer, and the next call gets a fresh worker; a crashed
 * worker fails only its own call; the over-cap refusal is decided on the
 * request thread; and where no worker can start, the in-process answer is the
 * same.
 *
 * These pins moved here from `@objectstack/mcp`'s `read_file` suite with the
 * pool itself. That suite keeps the in-process pins and how `read_file`
 * renders each answer (the facts block, the note, the coded busy refusal, the
 * could-not-read sentence for a rejected read); here the answer is the
 * extractor's own (`ExtractedContent`, or the rejection).
 *
 * Under vitest this module is the TypeScript source, which has no built worker
 * beside it, so the pool is pointed at the worker's source, started through
 * the repo's `tsx` loader.
 */

/** A one-page PDF whose page draws `text` in Helvetica, with a correct cross-reference table. */
function minimalPdf(text: string): Uint8Array {
  return pdfOf([`BT /F1 24 Tf 72 720 Td (${text}) Tj ET`]);
}

/** A PDF with one page per entry of `texts`, each page drawing its text in Helvetica. */
function multiPagePdf(texts: string[]): Uint8Array {
  return pdfOf(texts.map((text) => `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`));
}

/** A PDF whose pages each say `Page N text`, plus `drawOps(N)` path operators (what makes a page slow to read). */
function heavyPdf(pages: number, drawOps: (page: number) => number): Uint8Array {
  const streams: string[] = [];
  for (let i = 0; i < pages; i++) {
    const draw: string[] = [];
    for (let k = 0; k < drawOps(i + 1); k++) draw.push(`${(k * 7) % 600} ${(k * 13) % 780} m ${(k * 11) % 600} ${(k * 17) % 780} l S`);
    streams.push(`BT /F1 12 Tf 72 720 Td (Page ${i + 1} text) Tj ET\n${draw.join('\n')}`);
  }
  return pdfOf(streams);
}

/** A PDF with one page per content stream, Helvetica as the font, and a correct cross-reference table. */
function pdfOf(streams: string[]): Uint8Array {
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const kids: string[] = [];
  streams.forEach((stream, i) => {
    const pageId = 4 + i * 2;
    kids.push(`${pageId} 0 R`);
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${streams.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

/** A ZIP holding `entries`, each deflated, as a `.docx` is laid out. */
function zip(entries: Record<string, Buffer>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const docxBody = (paragraphs: string[]) =>
  Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') +
      '</w:body></w:document>',
  );

const pageTexts = (n: number) => Array.from({ length: n }, (_, i) => `Page ${i + 1} text`);

const DEFAULTS = { cpuBudgetMs: READ_FILE_CPU_BUDGET_MS_DEFAULT, maxConcurrent: READ_FILE_MAX_CONCURRENT_DEFAULT };

const pdfRead = (bytes: Uint8Array, name = 'file.pdf') => extractFileContent(bytes, 'application/pdf', name);

describe('the document extractor reads PDF and Word text on a worker pool, off the request thread', { timeout: 60_000 }, () => {
  const SOURCE_WORKER: ExtractionWorkerEntry = {
    url: new URL('./document-text-worker.ts', import.meta.url),
    execArgv: ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href],
  };
  beforeEach(() => {
    configureReadFileExtraction(DEFAULTS);
    configureExtractionWorkerEntry(SOURCE_WORKER);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    configureExtractionWorkerEntry(undefined);
    configureReadFileExtraction(DEFAULTS);
  });

  it('CONTROL: a small PDF and a small Word document read in full on a worker, the same answer the in-process path gives', async () => {
    const pdf = multiPagePdf(['Page one opens', 'Page two follows', 'Page three closes']);
    const docx = zip({ 'word/document.xml': docxBody(['Claim summary', 'Water &amp; mould']) });
    const read = () => Promise.all([pdfRead(pdf, 'three.pdf'), extractFileContent(docx, DOCX, 'summary.docx')]);

    const onWorker = await read();
    expect(extractionWorkerPoolStats().started).toBeGreaterThanOrEqual(1);
    expect(onWorker[0]).toEqual({
      kind: 'text',
      format: 'application/pdf',
      text: 'Page one opens\n\nPage two follows\n\nPage three closes',
      truncated: false,
    });
    expect(onWorker[1]).toEqual({ kind: 'text', format: DOCX, text: 'Claim summary\nWater & mould', truncated: false });

    // The in-process path: under vitest the built entry is not beside the
    // pool's source, so no worker starts, said once at warn with the reason.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureExtractionWorkerEntry(undefined);
    const inProcess = await read();
    expect(inProcess).toEqual(onWorker);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('not a built .js or .cjs file');
    expect(String(warn.mock.calls[0][0])).toContain('The CPU budget and the cap on extractions in flight still apply.');
  });

  it('an entry that fails before it is ready falls back to in-process, said once, and answers the same', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureExtractionWorkerEntry({ url: new URL('data:text/javascript,throw new Error("no extraction here")') });
    const pdf = minimalPdf('Read in-process');
    const first = await pdfRead(pdf, 'a.pdf');
    const second = await pdfRead(pdf, 'a.pdf');
    expect(first).toMatchObject({ kind: 'text', text: 'Read in-process' });
    expect(second).toEqual(first);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('no extraction here');
  });

  it('the request thread keeps ticking while a heavy PDF is read', async () => {
    const pdf = heavyPdf(120, () => 2250);
    await pdfRead(pdf, 'heavy.pdf'); // warm: the worker starts and loads unpdf
    let ticks = 0;
    const interval = setInterval(() => {
      ticks++;
    }, 1);
    const started = performance.now();
    const result = await pdfRead(pdf, 'heavy.pdf');
    const wallMs = performance.now() - started;
    clearInterval(interval);
    expect(result).toEqual({ kind: 'text', format: 'application/pdf', text: pageTexts(120).join('\n\n'), truncated: false });
    // In-process this count is 0 (pdf.js never yields a macrotask while it
    // reads). On the pool a 1 ms timer fires through the read: at least one
    // tick per 4 ms of wall time, and at least 20.
    expect({ ticks, enough: ticks >= 20 && ticks >= wallMs / 4 }).toMatchObject({ enough: true });
  });

  /**
   * The worker started with a preload that replaces `process.threadCpuUsage`
   * IN THE WORKER THREAD with a clock advancing `stepMs` on every read: the
   * worker's twin of the in-process stepping clock `read_file`'s suite spies on
   * the request thread's `process.cpuUsage`, which cannot reach a worker. "The
   * budget is spent" is then decided by how many checkpoints the extractor
   * reached, never by how fast, or how loaded, this machine is. The worker's
   * own code is unchanged: it reads the clock it always reads.
   */
  function steppingThreadCpuWorker(stepMs: number): ExtractionWorkerEntry {
    const clock = `let now = 0; process.threadCpuUsage = () => { now += ${stepMs * 1000}; return { user: now, system: 0 }; };`;
    return {
      ...SOURCE_WORKER,
      execArgv: [...(SOURCE_WORKER.execArgv ?? []), '--import', `data:text/javascript,${encodeURIComponent(clock)}`],
    };
  }

  it('out of CPU budget on the worker: the pages read so far, truncated, with the budget note, as in-process', async () => {
    // The budget is spent at the third checkpoint (3 x 1000 ms of the stepping
    // clock), so the read stops after page 3, whatever the runner's load. The
    // budget is 3000 ms, not a few tens, because the pool's wall-clock ceiling
    // is 5 budgets of REAL time: at 30 ms that ceiling (150 ms) cut a loaded
    // runner's read before page 1, answering "after page 0" with no text.
    configureReadFileExtraction({ cpuBudgetMs: 3000, maxConcurrent: 4 });
    configureExtractionWorkerEntry(steppingThreadCpuWorker(1000));
    const result = await pdfRead(heavyPdf(120, () => 2250), 'heavy.pdf');
    expect(result).toEqual({
      kind: 'text',
      format: 'application/pdf',
      text: pageTexts(3).join('\n\n'),
      truncated: true,
      note: 'Reading stopped at the CPU-time budget for one file (3000 ms) after page 3 of 120, so the text is partial. '
        + 'Download the file with the link for the rest.',
    });

    // Word: the budget is checked every 64 paragraphs. A 15 ms step spends the
    // same 3000 ms budget at the 200th checkpoint, 12,800 paragraphs in, which
    // is past the length cap, so the cap is what cuts the text that was read.
    configureExtractionWorkerEntry(steppingThreadCpuWorker(15));
    const paragraphs = Array.from({ length: 60_000 }, (_, i) => `Paragraph ${i + 1}`);
    const docx = zip({ 'word/document.xml': docxBody(paragraphs) });
    const word = await extractFileContent(docx, DOCX, 'long.docx');
    // The length cap still applies to what was read.
    expect(paragraphs.slice(0, 12_800).join('\n').length).toBeGreaterThan(100_000);
    expect(word).toEqual({
      kind: 'text',
      format: DOCX,
      text: paragraphs.slice(0, 12_800).join('\n').slice(0, 100_000),
      truncated: true,
      note: 'Reading stopped at the CPU-time budget for one file (3000 ms) after 12800 paragraphs, so the text is partial. '
        + 'Download the file with the link for the rest.',
    });
  });

  it('a worker past its wall-clock ceiling is terminated: the pages it sent back are the answer, and the next call gets a fresh worker', async () => {
    // [#48552] Where the read stops is decided by what the worker has sent
    // back, never by how fast, or how loaded, this machine is. This thread's
    // timers are the test's, so the ceiling (5 x 40 ms) passes when page 1 has
    // arrived and not before. The worker's CPU clock stands still, so a slow
    // page 1 cannot spend the budget and only the ceiling can stop this read.
    // The worker itself is the real one, busy inside page 2 when it is ended.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    configureExtractionWorkerEntry(steppingThreadCpuWorker(0));
    configureReadFileExtraction({ cpuBudgetMs: 40, maxConcurrent: 1 });
    await pdfRead(minimalPdf('Small'), 'small.pdf'); // warm the one worker
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 1 });
    const worker = documentTextState.idle[0];
    const exited = once(worker, 'exit');
    const pageOneArrived = new Promise<void>((resolve) => {
      worker.on('message', (message: ExtractionWorkerMessage) => {
        if (message.type === 'progress' && message.progress.kind === 'pdf-page') resolve();
      });
    });
    const reading = pdfRead(heavyPdf(3, (page) => (page === 2 ? 600_000 : 0)), 'stuck.pdf');
    await pageOneArrived;
    vi.advanceTimersByTime(5 * 40);
    const stopped = await reading;
    expect(stopped).toEqual({
      kind: 'text',
      format: 'application/pdf',
      text: 'Page 1 text',
      truncated: true,
      note: 'Reading stopped at the CPU-time budget for one file (40 ms) after page 1 of 3, so the text is partial. '
        + 'Download the file with the link for the rest.',
    });
    // The overrun worker is gone, not back in the pool: its thread has ended.
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 0 });
    await exited;

    await expect(pdfRead(minimalPdf('Served next'), 'small.pdf')).resolves.toMatchObject({ text: 'Served next' });
    expect(extractionWorkerPoolStats()).toEqual({ started: 2, idle: 1 });
  });

  it("a Node Buffer reads on a worker like any Uint8Array, and the caller's Buffer is left as it was", async () => {
    // A small Buffer lives in Node's shared allocation pool, whose memory
    // cannot be moved to a worker; a large one owns memory the move would
    // take from the caller. Each must be copied, never sliced, before it goes.
    const pooled = Buffer.from(minimalPdf('Pooled buffer'));
    const own = Buffer.alloc(pooled.byteLength + 8192);
    pooled.copy(own);
    const ownPdf = own.subarray(0, pooled.byteLength);
    const before = [Buffer.from(pooled), Buffer.from(ownPdf)];

    await expect(extractFileContent(pooled, 'application/pdf', 'pooled.pdf')).resolves.toMatchObject({ kind: 'text', text: 'Pooled buffer' });
    await expect(extractFileContent(ownPdf, 'application/pdf', 'own.pdf')).resolves.toMatchObject({ kind: 'text', text: 'Pooled buffer' });
    expect(extractionWorkerPoolStats().started).toBeGreaterThanOrEqual(1);
    expect(pooled.equals(before[0])).toBe(true);
    expect(ownPdf.equals(before[1])).toBe(true);
    expect(own.buffer.byteLength).toBeGreaterThan(0);
  });

  it('a worker that crashes fails only its own call, whose promise rejects, and is replaced', async () => {
    // A stand-in worker: it crashes on a file whose first byte is "X", and
    // otherwise answers the bytes as text, so the pool's own handling is what
    // is pinned.
    const standIn = [
      "import { parentPort } from 'node:worker_threads';",
      "parentPort.on('message', (job) => {",
      '  if (job.bytes[0] === 88) process.exit(7);',
      "  parentPort.postMessage({ type: 'done', result: { kind: 'text', format: 'application/pdf', text: new TextDecoder().decode(job.bytes), truncated: false } });",
      '});',
      "parentPort.postMessage({ type: 'ready' });",
    ].join('\n');
    configureExtractionWorkerEntry({ url: new URL(`data:text/javascript,${encodeURIComponent(standIn)}`) });
    configureReadFileExtraction({ cpuBudgetMs: 1000, maxConcurrent: 1 });
    await expect(pdfRead(new Uint8Array(Buffer.from('X marks the crash')), 'boom.pdf')).rejects.toThrow(
      'document extraction worker exited (code 7)',
    );
    expect(extractionWorkerPoolStats()).toEqual({ started: 1, idle: 0 });
    await expect(pdfRead(new Uint8Array(Buffer.from('fine')), 'fine.pdf')).resolves.toMatchObject({ text: 'fine' });
    expect(extractionWorkerPoolStats()).toEqual({ started: 2, idle: 1 });
  });

  it('over the cap is refused on the request thread, at once, with a retryable SERVICE_UNAVAILABLE, while workers read', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 3000, maxConcurrent: 2 });
    const pdf = heavyPdf(40, () => 2250);
    const inFlight = [pdfRead(pdf, 'a.pdf'), pdfRead(pdf, 'b.pdf')];
    try {
      const refused = await pdfRead(pdf, 'c.pdf').then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(ReadFileExtractionBusyError);
      expect(refused).toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
        maxConcurrent: 2,
        retryAfterSeconds: 3,
        message: 'The server is already reading 2 files, the most it reads at once, so this file was not read. Try again in about 3 seconds.',
      });
    } finally {
      await Promise.allSettled(inFlight);
    }
    for (const done of await Promise.all(inFlight)) expect(done).toMatchObject({ kind: 'text', text: pageTexts(40).join('\n\n') });
    // Both slots are free again, and the two workers wait in the pool.
    expect(extractionWorkerPoolStats()).toEqual({ started: 2, idle: 2 });
    await expect(pdfRead(minimalPdf('Free'), 'd.pdf')).resolves.toMatchObject({ text: 'Free' });
  });
});

/**
 * [#34855] A worker stopped at its wall-clock ceiling before it sent back the
 * first page or paragraph answers no text, with a reason saying the read
 * stopped before any was read, never one calling the text partial.
 *
 * The worker is a stand-in that sends back exactly the progress a test
 * scripts and then never answers, so the ceiling is what ends every read
 * here and how far the read got is fixed by the script, never by how fast, or
 * how loaded, this machine is: the clock decides when the read stops, never
 * where. The progress messages are the real extractor's
 * (`ExtractionProgress`), and the answer is built by the pool's own overrun
 * path, as for a real worker.
 */
describe('a worker stopped at its wall-clock ceiling before the first page answers no text, never partial text', { timeout: 30_000 }, () => {
  beforeEach(() => {
    // Ceiling = 5 x 100 ms of real time: room for the scripted progress to
    // arrive on a loaded runner, and every read here waits it out once.
    configureReadFileExtraction({ cpuBudgetMs: 100, maxConcurrent: 1 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    configureExtractionWorkerEntry(undefined);
    configureReadFileExtraction(DEFAULTS);
  });

  /** A stand-in worker that sends `progress` back for every job, then never answers it. */
  function stalledWorker(progress: unknown[]): ExtractionWorkerEntry {
    const source = [
      "import { parentPort } from 'node:worker_threads';",
      `const progress = ${JSON.stringify(progress)};`,
      "parentPort.on('message', () => {",
      "  for (const p of progress) parentPort.postMessage({ type: 'progress', progress: p });",
      '});',
      "parentPort.postMessage({ type: 'ready' });",
    ].join('\n');
    return { url: new URL(`data:text/javascript,${encodeURIComponent(source)}`) };
  }

  async function readStopped(progress: unknown[], name: string, mimeType: string): Promise<ExtractedContent> {
    configureExtractionWorkerEntry(stalledWorker(progress));
    const result = await extractFileContent(new Uint8Array(Buffer.from('never read')), mimeType, name);
    // The stalled worker is gone, not back in the pool: the ceiling ended it.
    expect(extractionWorkerPoolStats().idle).toBe(0);
    return result;
  }

  it('a PDF opened but stopped before page 1, and one stopped before it opened, answer no text and say so', async () => {
    const opened = await readStopped([{ kind: 'pdf-open', numPages: 120 }], 'heavy.pdf', 'application/pdf');
    expect(opened).toEqual({
      kind: 'none',
      reason: 'Reading stopped at the CPU-time budget for one file (100 ms) before page 1 of 120 was read, so no text came back. '
        + 'Download the file with the link instead.',
    });

    const unopened = await readStopped([], 'heavy.pdf', 'application/pdf');
    expect(unopened).toEqual({
      kind: 'none',
      reason: 'Reading stopped at the CPU-time budget for one file (100 ms) before page 1 was read, so no text came back. '
        + 'Download the file with the link instead.',
    });
  });

  it('a Word document stopped before its first paragraphs came back answers no text and says so', async () => {
    const result = await readStopped([], 'long.docx', DOCX);
    expect(result).toEqual({
      kind: 'none',
      reason: 'Reading stopped at the CPU-time budget for one file (100 ms) before the first paragraph was read, so no text came back. '
        + 'Download the file with the link instead.',
    });
  });

  it('CONTROL: a stop after page 1, or after the first paragraphs, still answers that text as partial', async () => {
    const pdf = await readStopped(
      [{ kind: 'pdf-open', numPages: 120 }, { kind: 'pdf-page', text: 'Page 1 text' }],
      'heavy.pdf',
      'application/pdf',
    );
    expect(pdf).toEqual({
      kind: 'text',
      format: 'application/pdf',
      text: 'Page 1 text',
      truncated: true,
      note: 'Reading stopped at the CPU-time budget for one file (100 ms) after page 1 of 120, so the text is partial. '
        + 'Download the file with the link for the rest.',
    });

    const word = await readStopped([{ kind: 'docx-paragraphs', text: 'P1\nP2\n', paragraphs: 64 }], 'long.docx', DOCX);
    expect(word).toEqual({
      kind: 'text',
      format: DOCX,
      text: 'P1\nP2',
      truncated: true,
      note: 'Reading stopped at the CPU-time budget for one file (100 ms) after 64 paragraphs, so the text is partial. '
        + 'Download the file with the link for the rest.',
    });
  });
});

/**
 * [#39023] The bounds a caller hands `configureReadFileExtraction` follow the
 * rule the host variables follow: each a positive whole number. A `NaN` cap
 * used to leave the cap off without a word (`inFlight >= NaN` is never true),
 * and a negative one refused every read; now either throws, naming the bound,
 * and the bounds in force stay as they were.
 */
describe('configureReadFileExtraction refuses limits that are not positive whole numbers', () => {
  afterEach(() => {
    configureReadFileExtraction(DEFAULTS);
  });

  it.each([
    ['maxConcurrent', Number.NaN],
    ['maxConcurrent', -1],
    ['maxConcurrent', 0],
    ['maxConcurrent', Number.POSITIVE_INFINITY],
    ['maxConcurrent', 1.5],
    ['cpuBudgetMs', Number.NaN],
    ['cpuBudgetMs', -2000],
    ['cpuBudgetMs', Number.POSITIVE_INFINITY],
  ] as const)('limits.%s = %s throws a RangeError naming it, and the bounds in force are unchanged', (name, value) => {
    configureReadFileExtraction({ cpuBudgetMs: 750, maxConcurrent: 3 });
    const limits = { cpuBudgetMs: 750, maxConcurrent: 3, [name]: value };
    expect(() => configureReadFileExtraction(limits)).toThrow(RangeError);
    expect(() => configureReadFileExtraction(limits)).toThrow(`limits.${name} must be a positive whole number`);
    expect(activeReadFileExtractionLimits()).toEqual({ cpuBudgetMs: 750, maxConcurrent: 3 });
  });

  it('CONTROL: positive whole numbers are the bounds in force, and so are the host variables when no limits are passed', () => {
    expect(configureReadFileExtraction({ cpuBudgetMs: 1, maxConcurrent: 1 })).toEqual({ cpuBudgetMs: 1, maxConcurrent: 1 });
    expect(activeReadFileExtractionLimits()).toEqual({ cpuBudgetMs: 1, maxConcurrent: 1 });
    expect(configureReadFileExtraction()).toEqual(activeReadFileExtractionLimits());
  });
});
