// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'tsup';

import { dropSourcesContent } from '../../../scripts/tsup-drop-sources-content.mjs';

export default defineConfig({
  entry: ['src/index.ts'],
  splitting: false,
  sourcemap: true,
  clean: true,
  dts: !process.env.OS_SKIP_DTS,
  format: ['esm', 'cjs'],
  target: 'es2020',
  // `@node-rs/jieba` is a native addon (a prebuilt binary per platform, picked
  // at load) and an OPTIONAL dependency: it is loaded once, by a dynamic
  // import, and its absence is a reported fallback, not a crash. Named here
  // rather than left to tsup's dependency auto-externals, so the bundle never
  // tries to resolve or inline it whatever field of package.json it sits in.
  external: ['@node-rs/jieba', /^@node-rs\/jieba\//],
  esbuildOptions: dropSourcesContent,
});
