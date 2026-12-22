// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43090] `readUndeclaredUniqueIndexes` on the REMOTE face. That face keeps its
 * declared tables in a map of its own and reads its catalog through the
 * transport, so a reader that asked only the local maps would answer "none" over
 * a database it never looked at.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { readUndeclaredUniqueIndexes } from '@objectstack/driver-sql';
import { TursoDriver } from './turso-driver.js';

const scratch = mkdtempSync(join(tmpdir(), 'turso-remote-undeclared-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

it('names a leftover UNIQUE index on a remote database', async () => {
  const client = createClient({ url: `file:${join(scratch, 'a.db')}` });
  const driver = new TursoDriver({ url: 'libsql://undeclared.example.turso.io', client });
  const note = { name: 'note', fields: { title: { type: 'text' } } };
  try {
    await driver.connect();
    expect(driver.transportMode).toBe('remote');
    await driver.syncSchema('note', note);
    expect(await readUndeclaredUniqueIndexes(driver)).toEqual([]);
    await client.execute('CREATE UNIQUE INDEX qa_ix_title ON note (title)');
    expect(await readUndeclaredUniqueIndexes(driver)).toEqual([
      { table: 'note', indexName: 'qa_ix_title', columns: ['title'], definition: 'UNIQUE (title)', dropStatement: 'DROP INDEX "qa_ix_title";' },
    ]);
  } finally {
    await driver.disconnect().catch(() => {});
    client.close();
  }
});
