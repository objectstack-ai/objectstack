// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { performance } from 'node:perf_hooks';
import { parentPort } from 'node:worker_threads';

import { extractDocument, preloadPdfReader, type CpuBudget } from './document-text-extract.js';
import type { ExtractionWorkerMessage, ExtractionWorkerRequest } from './document-text-pool.js';

/**
 * [#31828] The document extraction worker (`@objectstack/core/document-text`):
 * one job at a time, a PDF's or a Word document's text, read by the same extractors the in-process path runs
 * (`extractDocument`), so a worker's answer is the in-process answer.
 *
 *  - Each page (PDF) or each 64 paragraphs (Word) is sent back as it is read,
 *    so a worker the pool terminates at its wall-clock ceiling still answers
 *    what it had read.
 *  - The CPU budget is this THREAD's CPU time. `process.cpuUsage()` inside a
 *    worker counts the whole process (every other worker and the request
 *    thread), so it is `process.threadCpuUsage()` where this Node has it (the
 *    Node 22 line this was measured on does), and otherwise the worker's
 *    event-loop active time
 *    (`performance.eventLoopUtilization()`), which a worker that does nothing
 *    else spends only on this job.
 *  - An extractor that throws answers `failed` and the worker stays usable;
 *    the caller's promise rejects, as in-process (`read_file` answers its
 *    could-not-read sentence).
 *  - What it would print on stdout goes to stderr (stdout is the protocol
 *    stream on a stdio transport), redirected here rather than by the pool
 *    reading the worker's stdout, which would keep the process alive; and
 *    what a job printed reaches the parent before the job's answer does.
 *  - `unpdf` stays a dynamic import (never loaded with the package), and the
 *    worker loads and sets it up before it says it is ready (`preloadPdfReader`), so the
 *    load is part of the worker's start and never of a job's ceiling.
 */

/** This thread's CPU time, in milliseconds. */
const threadCpuMs: () => number =
  typeof process.threadCpuUsage === 'function'
    ? () => {
        const used = process.threadCpuUsage();
        return (used.user + used.system) / 1000;
      }
    : () => performance.eventLoopUtilization().active;

function startThreadCpuBudget(budgetMs: number): CpuBudget {
  const start = threadCpuMs();
  return {
    budgetMs,
    spent: () => threadCpuMs() - start >= budgetMs,
  };
}

const port = parentPort;
if (port) {
  // Anything this worker prints is a diagnostic, and stdout is the protocol
  // stream on a stdio transport, so what would go to stdout (`console.log`
  // included) goes to stderr. It is done here, in the worker, because the
  // pool must not read a worker's stdout to move it: a stdout the parent reads
  // keeps the worker's message port referenced until the worker exits, and an
  // idle worker would then keep a short-lived process from exiting
  // (`document-text-pool.ts`, `startWorker`).
  process.stdout.write = process.stderr.write.bind(process.stderr);
  // What a worker prints travels to the parent's stderr apart from its
  // messages, and a parent that is otherwise done (a script that read one
  // document) exits as soon as it has the answer, so what this job printed
  // must have reached the parent first: a write's callback runs once the
  // parent has taken every chunk before it.
  const printed = () => new Promise<void>((resolve) => process.stderr.write('', () => resolve()));
  const send = (message: ExtractionWorkerMessage) => port.postMessage(message);
  port.on('message', (job: ExtractionWorkerRequest) => {
    void (async () => {
      let answer: ExtractionWorkerMessage;
      try {
        const result = await extractDocument(job.kind, job.bytes, startThreadCpuBudget(job.cpuBudgetMs), (progress) =>
          send({ type: 'progress', progress }),
        );
        answer = { type: 'done', result };
      } catch (err) {
        answer = { type: 'failed', message: (err as Error)?.message ?? String(err) };
      }
      await printed();
      send(answer);
    })();
  });
  // Ready only once pdf.js is loaded and set up: that belongs to the worker's start
  // (bounded by the pool's start timeout), never to a job's ceiling.
  void preloadPdfReader().then(() => send({ type: 'ready' }));
}
