// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The shared preset, plus source aliases for the workspace packages these tests
// run: unaliased, the workspace links resolve to `dist/`, and a verdict about
// the notice (the zone its times are in, the schemas its page and menu entry
// must pass) would follow build state, not the checkout.
// `pnpm check:test-source-alias` is the gate. ANCHORED regexes in the array
// form: a bare string `find` matches by prefix, so `@objectstack/spec` would
// swallow `/system` into `…/src/index.ts/system`.
import path from 'node:path';

import { defineConfig, mergeConfig } from 'vitest/config';

import preset from '../../../vitest.preset.mts';

export default mergeConfig(preset, defineConfig({
  resolve: {
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(import.meta.dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/spec\/system$/, replacement: path.resolve(import.meta.dirname, '../../spec/src/system/index.ts') },
      { find: /^@objectstack\/spec\/ui$/, replacement: path.resolve(import.meta.dirname, '../../spec/src/ui/index.ts') },
    ],
  },
}));
