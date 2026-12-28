import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { IncomingMessage, ServerResponse } from 'node:http';
// Hook parameters are annotated explicitly for the reason
// `scripts/vite-maplibre-worker.ts` gives.
import type { Plugin, ResolvedConfig, Rollup, ViteDevServer } from 'vite';

/**
 * pdf.js reads part of what a PDF needs from files it fetches by URL while a
 * document is open, so no bundler can see them (objectstack#46128):
 *
 *   - `cmaps/`: the character maps of a Chinese, Japanese or Korean PDF that
 *     names a standard encoding instead of carrying its own;
 *   - `standard_fonts/`: stand-ins for the 14 fonts a PDF may name unembedded;
 *   - `wasm/`: the JBIG2 and JPEG 2000 decoders a scanned document needs;
 *   - `iccs/`: the CMYK colour profile.
 *
 * Without them such a page opens blank, or with its text missing, and nothing
 * else fails. This plugin copies the four directories to `<assetsDir>/pdfjs/`,
 * where `PdfView` (`@object-ui/fields`) looks: beside its own chunk. In dev it
 * serves the same files. A pdf.js upgrade that moves one fails the build.
 */
export const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const;

const REQUEST_RE = new RegExp(`/pdfjs/((?:${PDFJS_ASSET_DIRS.join('|')})/[A-Za-z0-9._-]+)$`);

const CONTENT_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript; charset=utf-8',
};

/** The file a dev request names, as a path under the pdf.js package, or null. */
export function pdfjsAssetOf(url: string | undefined): string | null {
  return REQUEST_RE.exec((url ?? '').split('?')[0]!)?.[1] ?? null;
}

/** Every file to copy, as paths under the pdf.js package. Throws when a directory is gone or empty. */
export function listPdfjsAssets(packageDir: string): string[] {
  return PDFJS_ASSET_DIRS.flatMap((dir) => {
    const full = path.join(packageDir, dir);
    const names = fs.existsSync(full) ? fs.readdirSync(full).filter((name) => fs.statSync(path.join(full, name)).isFile()) : [];
    if (names.length === 0) {
      throw new Error(
        `pdfjs-dist has no '${dir}/' files in ${packageDir}. Its layout changed: update ` +
          `ui/scripts/vite-pdfjs-assets.ts and PdfView together, or some PDFs open with their text missing.`,
      );
    }
    return names.map((name) => `${dir}/${name}`);
  });
}

/** Copies pdf.js's fetched files beside the build's chunks, and serves them in dev. */
export function vitePdfjsAssets(anchor: string): Plugin {
  // Resolved from the package that depends on pdf.js, so the files are the
  // version whose code is bundled.
  const packageDir = path.dirname(createRequire(anchor).resolve('pdfjs-dist/package.json'));
  let assetsDir = 'assets';
  return {
    name: 'pdfjs-assets',
    configResolved(config: ResolvedConfig) {
      assetsDir = config.build.assetsDir;
    },
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const asset = pdfjsAssetOf(req.url);
        const file = asset && path.join(packageDir, asset);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader('Content-Type', CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream');
        res.end(fs.readFileSync(file));
      });
    },
    generateBundle(this: Rollup.PluginContext) {
      for (const asset of listPdfjsAssets(packageDir)) {
        this.emitFile({
          type: 'asset',
          fileName: path.posix.join(assetsDir, 'pdfjs', asset),
          source: fs.readFileSync(path.join(packageDir, asset)),
        });
      }
    },
  };
}
