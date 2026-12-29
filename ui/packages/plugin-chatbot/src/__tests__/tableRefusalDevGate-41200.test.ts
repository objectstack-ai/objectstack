// @vitest-environment node
/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41200 — the refused `data-table` part's warning is development
 * only, in the Console's production build too.
 *
 * Pinned against the BUILD, not the runtime: under vitest `process` is node's,
 * so both spellings of the gate read the same `NODE_ENV`. What differs is the
 * production build: Vite replaces the literal `process.env.NODE_ENV`, while an
 * optional chain off `globalThis.process` survives it and reads the Console's
 * `window.process` shim, which says `development` unconditionally.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { transformWithOxc } from 'vite';

const SOURCE_PATH = fileURLToPath(new URL('../toolResultParsers.ts', import.meta.url));

describe('the table refusal warning folds away in a production build (objectstack#41200)', () => {
  it('reads only the bundler-replaced literal, so the Console build leaves no NODE_ENV read behind', async () => {
    // The Console's `define` (`ui/apps/console/vite.config.ts`) plus the
    // `process.env.NODE_ENV` Vite adds for a production build.
    const { code } = await transformWithOxc(readFileSync(SOURCE_PATH, 'utf8'), SOURCE_PATH, {
      lang: 'ts',
      define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    });
    expect(code).not.toMatch(/NODE_ENV/);
    expect(code).not.toMatch(/globalThis\.process|\.process\?\./);
    expect(code).toContain('"production" !== "production"');
  });
});
