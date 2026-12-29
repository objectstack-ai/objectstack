/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43262 — the one recogniser of a code-split chunk that failed to
 * load, shared by every error boundary that offers recovery.
 */

import { describe, it, expect } from 'vitest';
import { isChunkFetchError } from './chunkFetchError';
import * as barrel from './index';

describe('isChunkFetchError (objectstack#43262)', () => {
  it.each([
    ['Chromium', new TypeError('Failed to fetch dynamically imported module: http://x.test/assets/a-1.js')],
    ['Firefox', new TypeError('error loading dynamically imported module: http://x.test/assets/a-1.js')],
    ['Safari', new TypeError('Importing a module script failed.')],
    ['Vite CSS preload', new Error('Unable to preload CSS for /assets/a-1.css')],
  ])('recognises the %s message', (_engine, error) => {
    expect(isChunkFetchError(error)).toBe(true);
  });

  it.each([
    ['a render error', new Error('Widget exploded!')],
    ['a network read', new TypeError('Failed to fetch')],
    ['a bare message string', 'Failed to fetch dynamically imported module'],
    ['null', null],
  ])('does not recognise %s', (_what, error) => {
    expect(isChunkFetchError(error)).toBe(false);
  });

  it('is exported from the package barrel, for the app-shell and console boundaries', () => {
    expect(barrel.isChunkFetchError).toBe(isChunkFetchError);
  });
});
