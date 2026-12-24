// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44066 — the rows of the top bar's menus follow the reading direction.
 *
 * In Arabic a menu reads right to left. An icon spaced with `mr-2` then sits
 * against its label, and a tick pushed with `ml-auto` does not reach the row's
 * end. The four menus name the start and the end of the row (`me-*`, `ms-*`).
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LAYOUT = path.resolve(import.meta.dirname, '..');

describe('menu rows space their icon and tick by reading direction (objectstack#44066)', () => {
  it.each(['AccountMenu', 'HelpMenu', 'LocaleSwitcher', 'ModeToggle'])('%s', (name) => {
    const src = readFileSync(path.join(LAYOUT, `${name}.tsx`), 'utf-8');
    expect(src).toMatch(/\bm[se]-(?:2|auto)\b/);
    expect(src.match(/(?<![\w-])m[lr]-[\w.]+/g) ?? []).toEqual([]);
  });
});
