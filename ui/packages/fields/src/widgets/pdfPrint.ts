/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Dots per inch of a printed page: sharp text at a size a long file can afford. */
const PRINT_DPI = 150;
/** PDF user space is 72 units to the inch. */
const PDF_DPI = 72;
/** pdf.js's `AnnotationMode.ENABLE`: annotations are drawn into the page. */
const DRAW_ANNOTATIONS = 1;

/**
 * Print an open PDF (objectstack#46128): each page is drawn as an image into a
 * child of `<body>`, which is then the only thing on paper, and the browser's
 * own print dialog opens. The image tree goes away once printing ends.
 *
 * `aborted` is asked between pages, so closing the preview stops a long file.
 */
export async function printPdf(pdf: PDFDocumentProxy, aborted: () => boolean): Promise<void> {
  const paper = document.createElement('div');
  paper.setAttribute('data-pdf-paper', '');
  const urls: string[] = [];
  const cleanUp = () => {
    paper.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  };
  try {
    const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
    const style = document.createElement('style');
    // Unlayered and `!important`, over the Console's own print sheet.
    style.textContent = `
      [data-pdf-paper] { display: none; }
      @media print {
        @page { size: ${first.width}pt ${first.height}pt; margin: 0; }
        html, body { margin: 0 !important; padding: 0 !important; }
        body > :not([data-pdf-paper]) { display: none !important; }
        [data-pdf-paper] { display: block !important; }
        [data-pdf-paper] > img { display: block; width: 100%; height: auto; max-height: 100vh; object-fit: contain; break-after: page; break-inside: avoid; }
        [data-pdf-paper] > img:last-child { break-after: auto; }
      }`;
    paper.append(style);
    for (let number = 1; number <= pdf.numPages; number += 1) {
      if (aborted()) return cleanUp();
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: PRINT_DPI / PDF_DPI });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport, intent: 'print', annotationMode: DRAW_ANNOTATIONS }).promise;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) throw new Error(`Page ${number} could not be drawn for printing.`);
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = document.createElement('img');
      img.alt = '';
      img.src = url;
      await img.decode();
      paper.append(img);
    }
    if (aborted()) return cleanUp();
    document.body.append(paper);
    window.addEventListener('afterprint', cleanUp, { once: true });
    window.print();
  } catch (error) {
    cleanUp();
    throw error;
  }
}
