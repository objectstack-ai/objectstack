import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { PDFJS_ASSET_DIRS, listPdfjsAssets, pdfjsAssetOf } from '../vite-pdfjs-assets';

/**
 * objectstack#46128: pdf.js fetches character maps, stand-in fonts and image
 * decoders by URL, so a build that does not copy them opens some PDFs with
 * their text missing and reports nothing. These pins hold the copy to what the
 * installed pdf.js ships.
 */
const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packageDir = path.dirname(createRequire(path.join(uiRoot, 'packages/fields/package.json')).resolve('pdfjs-dist/package.json'));

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('listPdfjsAssets', () => {
  it('lists the files a Chinese, a scanned and an unembedded PDF need, from the installed pdf.js', () => {
    expect(listPdfjsAssets(packageDir)).toEqual(
      expect.arrayContaining(['cmaps/UniGB-UCS2-H.bcmap', 'wasm/openjpeg.wasm', 'wasm/jbig2.wasm', 'standard_fonts/LiberationSans-Regular.ttf']),
    );
  });

  it('fails when a directory has moved', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfjs-'));
    made.push(dir);
    for (const name of PDFJS_ASSET_DIRS.filter((d) => d !== 'wasm')) {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, 'a.bin'), '');
    }
    expect(() => listPdfjsAssets(dir)).toThrow(/'wasm\/'/);
  });
});

describe('pdfjsAssetOf', () => {
  it('names the file a dev request asks for, whatever chunk asked', () => {
    expect(pdfjsAssetOf('/_console/src/widgets/pdfjs/cmaps/UniGB-UCS2-H.bcmap?v=1')).toBe('cmaps/UniGB-UCS2-H.bcmap');
  });

  it.each(['/pdfjs/package.json', '/pdfjs/cmaps/../package.json', '/pdfjs/cmaps/', undefined])('answers nothing for %s', (url) => {
    expect(pdfjsAssetOf(url)).toBeNull();
  });
});
