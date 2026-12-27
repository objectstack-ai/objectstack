// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** #44246: the inherited `incrementById` runs on sql.js, and what it wrote reaches the file. */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteWasmDriver } from '../src/index.js';

const SHAPE = { name: 'stock', fields: { qty: { type: 'number' } } } as any;

describe('SqliteWasmDriver.incrementById', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

  it('takes decimals away to exactly 0, refuses one more, and persists the result', async () => {
    dir = mkdtempSync(join(tmpdir(), 'wasm-increment-'));
    const filename = join(dir, 'db.sqlite');
    const driver = new SqliteWasmDriver({ filename });
    await driver.connect();
    await driver.initObjects([SHAPE]);
    await driver.create('stock', { id: 'r1', qty: 0.3 });
    const answers = [];
    for (let i = 0; i < 4; i++) {
      answers.push((await driver.incrementById('stock', 'r1', { increment: { qty: { by: -0.1, min: 0 } } }))?.qty);
    }
    expect(answers).toEqual([0.2, 0.1, 0, undefined]);
    await driver.disconnect();

    const cold = new SqliteWasmDriver({ filename });
    await cold.connect();
    await cold.initObjects([SHAPE]);
    expect(await cold.findOne('stock', { where: { id: 'r1' } })).toMatchObject({ qty: 0 });
    await cold.disconnect();
  });
});
