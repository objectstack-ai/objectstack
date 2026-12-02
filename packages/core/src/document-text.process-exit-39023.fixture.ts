// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39023] Spawned by `document-text.process-exit-39023.test.ts`: a process
 * that reads one document through the extractor and does nothing else, the
 * shape of a CLI command or a batch script. It prints one JSON line (the
 * answer and the pool's stats) and then has nothing left to do, so it must
 * exit on its own, with the worker that read the document idle in the pool.
 *
 * Run as `node --import tsx <this file> <marker>`. The pool is pointed at the
 * worker's TypeScript source through the same loader, plus a preload that
 * makes the worker print `<marker>` on its own stdout, once, the first time
 * it reads its CPU clock during the job: what a worker prints must reach this
 * process's stderr, never its stdout.
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { configureExtractionWorkerEntry, extractFileContent } from './document-text.js';
import { extractionWorkerPoolStats } from './document-text-pool.js';

const marker = process.argv[2] ?? 'worker-stdout-marker';

const printOnceOnStdout = [
  'const real = typeof process.threadCpuUsage === "function" ? process.threadCpuUsage.bind(process) : undefined;',
  'let said = false;',
  'process.threadCpuUsage = (...args) => {',
  `  if (!said) { said = true; console.log(${JSON.stringify(`${marker} console.log`)}); process.stdout.write(${JSON.stringify(`${marker} stdout.write\n`)}); }`,
  '  return real ? real(...args) : { user: 0, system: 0 };',
  '};',
].join('\n');

configureExtractionWorkerEntry({
  url: new URL('./document-text-worker.ts', import.meta.url),
  execArgv: [
    '--import',
    pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href,
    '--import',
    `data:text/javascript,${encodeURIComponent(printOnceOnStdout)}`,
  ],
});

/** A one-page PDF whose page draws `text` in Helvetica, with a correct cross-reference table. */
function onePagePdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 3 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

const result = await extractFileContent(onePagePdf('One document'), 'application/pdf', 'one.pdf');
console.log(JSON.stringify({ result, pool: extractionWorkerPoolStats() }));
