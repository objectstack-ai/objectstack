/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43896 — no dialog or side sheet header goes back to a physical side.
 *
 * The close button sits at the END of the title's line. A header that aligns its
 * text `text-left`, or keeps the button's room with `pr-*`, is right in English
 * and puts the title under the button in Arabic. This reads the class list of
 * the header, title and description of every dialog, side sheet and confirmation
 * in `ui/` (objectstack#44066 added the confirmation and the description).
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = path.resolve(import.meta.dirname, '../../../..');
const HEADER = /<(?:Dialog|Sheet|AlertDialog)(?:Header|Title|Description)\b[^>]*?className=(?:"([^"]*)"|\{cn\(([^)]*)\))/g;
const PHYSICAL = /(?:^|[\s"'`:])(?:text-left|text-right|pr-(?:[6-9]|\d\d))(?![\w-])/;

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(full);
    else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) yield full;
  }
}

describe('dialog and side sheet headers name the ends of the line, not the sides (objectstack#43896)', () => {
  it('no header aligns or pads by left or right', () => {
    let read = 0;
    const found: string[] = [];
    for (const root of ['packages', 'apps/console/src']) {
      for (const file of sources(path.join(UI, root))) {
        for (const m of readFileSync(file, 'utf-8').matchAll(HEADER)) {
          read += 1;
          const classes = m[1] ?? m[2];
          if (PHYSICAL.test(classes)) found.push(`${path.relative(UI, file)}: ${classes}`);
        }
      }
    }
    expect(read).toBeGreaterThan(20);
    expect(found).toEqual([]);
  });
});
