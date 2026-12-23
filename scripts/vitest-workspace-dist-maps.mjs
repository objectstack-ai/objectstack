// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The vite plugin that loads the workspace packages' built `dist/` bundles
// WITHOUT their own source maps. A package whose suite boots real stacks adds
// it to its own config:
//
//   plugins: [workspaceDistWithoutSourceMaps()]
//
// Not a key of `vitest.preset.mts`: that preset carries one setting for every
// re-exporter, and this one belongs only to suites whose memory was measured.
// A `.mjs` with a hand-written `.d.mts` beside it, for the reason given in
// `vitest-memory-tmp.mjs`.
//
// ## Why
//
// Such a suite's memory is module loading, not test bodies: every test file
// that boots a stack pulls in roughly 1,400 modules, and vitest INLINES every
// module that does not sit under `node_modules`. That includes the other
// workspace packages' `dist/` bundles (pnpm links them, vite resolves the real
// path). Inlined means vite transforms the bundle in the main process and ships
// the result to the fork as a string.
//
// For a bundle that carries a `.map`, vite then reads every TypeScript file the
// map names and injects it as `sourcesContent` (the build drops that field on
// purpose: `scripts/tsup-drop-sources-content.mjs`), combines the map with its
// own SSR map, and vitest appends the result to the module as inline base64. So
// each fork receives the whole original source of every such package a second
// time, and the main process holds the decoded maps of all of them.
//
// The cost is the combine itself, not only its content: keeping the positions
// and dropping just the injected source saves about half as much. The measured
// numbers are in each config that uses the plugin.
//
// ## What it changes
//
// Nothing about WHICH module a specifier resolves to: a config's aliases are
// untouched and every bundle is still inlined, so its own workspace imports
// still go through them. Only a stack frame inside another package's `dist/`
// changes: it names the bundle rather than that package's TypeScript source.
// Frames in the package's own source and in every aliased source keep theirs.
const WORKSPACE_PACKAGES_DIR = `${path
  .resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages')
  .split(path.sep)
  .join('/')}/`;
const BUILT_BUNDLE = /\/dist\/[^?]+\.m?js$/;

export function workspaceDistWithoutSourceMaps() {
  return {
    name: 'objectstack:workspace-dist-without-source-maps',
    enforce: /** @type {const} */ ('pre'),
    /** @param {string} id */
    async load(id) {
      if (!id.startsWith(WORKSPACE_PACKAGES_DIR) || id.includes('/node_modules/') || !BUILT_BUNDLE.test(id)) {
        return null;
      }
      const code = await readFile(id, 'utf8');
      // `mappings: ''` is vite's "this module has no map" signal: its SSR
      // transform then keeps the empty map instead of building and combining
      // one, and vitest inlines nothing (it inlines only a map with a version).
      return { code: code.replace(/^\/\/# sourceMappingURL=.*$/gm, ''), map: { mappings: /** @type {const} */ ('') } };
    },
  };
}
