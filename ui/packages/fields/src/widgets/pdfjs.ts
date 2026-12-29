/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * pdf.js, loaded when the first PDF opens and never before (objectstack#46128).
 *
 * The `legacy` build is the one pdf.js makes for browsers that lag: the default
 * build calls methods only the newest ones have.
 *
 * What pdf.js fetches by URL while a document is open (character maps, stand-in
 * fonts, image decoders) is served from `pdfjs/` beside this chunk, where the
 * Console's build copies it (`ui/scripts/vite-pdfjs-assets.ts`). A host that
 * does not copy it still shows every PDF that carries its own fonts.
 */

// The test program reads only what is imported, and a declaration file cannot be.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./pdfjs-worker.d.ts" />

type PdfjsCore = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type PdfjsViewer = typeof import('pdfjs-dist/legacy/web/pdf_viewer.mjs');

export interface Pdfjs {
  core: PdfjsCore;
  viewer: PdfjsViewer;
}

let pending: Promise<Pdfjs> | null = null;

async function importPdfjs(): Promise<Pdfjs> {
  // The viewer module reads the core off a global, so the core comes first.
  const [core, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  core.GlobalWorkerOptions.workerSrc = worker.default;
  return { core, viewer: await import('pdfjs-dist/legacy/web/pdf_viewer.mjs') };
}

/** pdf.js, once per page. A failed load is not remembered: the next PDF asks again. */
export function loadPdfjs(): Promise<Pdfjs> {
  if (!pending) {
    pending = importPdfjs();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

/** The `getDocument` options naming the files beside this chunk. */
export function pdfjsAssetUrls(): Record<string, string | boolean> {
  let base: string;
  try {
    // Not a literal argument: the bundler would look for the directory itself.
    const dir = 'pdfjs/';
    base = new URL(dir, import.meta.url).href;
  } catch {
    return {};
  }
  return {
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  };
}
