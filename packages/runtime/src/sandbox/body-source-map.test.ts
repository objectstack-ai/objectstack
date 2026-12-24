// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the log line of a failed body takes from a source map, and that it does
 * without one it cannot use. The way from a real build to the log is held by
 * `packages/cli/test/handler-source-map.test.ts`.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { bodyErrorPositionFields, rememberBodyErrorPosition } from './body-error-position.js';
import { bodyChecksum, rememberBodyMapsOf } from './body-source-map.js';

const SOURCE = "const a = '😀';\nconst b = '😀'; prise;\nreturn b;";
/** Line 2 of the text, from its start and from UTF-16 column 16 on: lines 5 and 7 of the file. Lines 1 and 3 are not mapped. */
const MAP = JSON.stringify({ version: 3, sources: ['src/logic/a.ts'], names: [], mappings: ';AAIA,gBAEE' });

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-body-maps-'));
  mkdirSync(join(dir, 'body-maps'));
  rememberBodyMapsOf(join(dir, 'objectstack.json'));
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

const keep = (text: string): void => writeFileSync(join(dir, 'body-maps', `${bodyChecksum(SOURCE)}.json`), text);
const origin = { kind: 'hook', name: 'b' } as const;
const fields = (frames: Array<{ line: number; column: number }>, env = 'development') => {
  vi.stubEnv('NODE_ENV', env);
  const err = new Error('no');
  rememberBodyErrorPosition(err, { ...origin, frames });
  return bodyErrorPositionFields(err, origin, SOURCE);
};

describe('the source map of a failed body', () => {
  it('names the file and line of each place it knows, and leaves out the text the build added', () => {
    keep(MAP);
    // Column 16 in characters is column 17 in UTF-16 units.
    expect(fields([{ line: 2, column: 16 }, { line: 2, column: 1 }, { line: 3, column: 1 }]).source)
      .toBe('src/logic/a.ts:7:3 (called from src/logic/a.ts:5:1)');
    expect(fields([{ line: 3, column: 1 }])).not.toHaveProperty('source');
  });

  it('is read in development alone; the checksum stands in every log', () => {
    keep(MAP);
    const checksum = bodyChecksum(SOURCE).slice(0, 12);
    expect(fields([{ line: 2, column: 1 }], 'production')).toEqual({ at: "hook 'b' line 2, column 1", checksum });
    expect(fields([{ line: 2, column: 1 }])).toMatchObject({ checksum, source: 'src/logic/a.ts:5:1' });
  });

  it.each([['is not JSON', '{'], ['is not a map', '{"version":3}'], ['has broken mappings', '{"version":3,"sources":[],"mappings":"!!"}']])(
    'one that %s is no source, and no second error', (_, text) => {
      keep(text);
      expect(fields([{ line: 2, column: 1 }])).toMatchObject({ at: "hook 'b' line 2, column 1", sourceLine: "const b = '😀'; prise;" });
      expect(fields([{ line: 2, column: 1 }])).not.toHaveProperty('source');
    });
});
