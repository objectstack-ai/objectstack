// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47614] `os db clean` refuses the URL of a retired engine in the words every
 * boot uses, and its messages name any other database that is not a file by its
 * kind.
 */

import '@objectstack/service-datasource';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Config } from '@oclif/core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { retiredMemoryEngineMessage, retiredMongodbDriverMessage } from '@objectstack/runtime';
import DbClean from './clean.js';

// At module scope: the load is the whole cost (`clean.operator-text-21418.test.ts`).
const config = await Config.load({
  root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'),
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function clean(argv: string[]): Promise<string> {
  const lines: string[] = [];
  for (const method of ['log', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')); });
  }
  await expect(DbClean.run(argv, config)).rejects.toMatchObject({ oclif: { exit: 1 } });
  return lines.join('\n');
}

describe('os db clean on a retired engine', () => {
  it.each([
    ['mongodb://', 'mongodb://svc:s3cret@docs.internal/app', retiredMongodbDriverMessage],
    ['mongodb+srv://', 'mongodb+srv://svc:s3cret@docs.internal/app', retiredMongodbDriverMessage],
    ['memory://', 'memory://app', retiredMemoryEngineMessage],
  ])('%s, from --database or OS_DATABASE_URL', async (scheme, url, message) => {
    for (const fromEnv of [false, true]) {
      vi.stubEnv('OS_DATABASE_URL', fromEnv ? url : undefined);
      const out = await clean(fromEnv ? [] : ['--database', url]);
      expect(out).toContain(message(`A database URL with the "${scheme}" scheme`));
      expect(out).not.toMatch(/s3cret|docs\.internal/);
    }
  });
});

describe('os db clean names the database without its credentials', () => {
  const NOT_SHOWN = 'Not a SQLite database path: the value is not a file path';
  it.each([
    ['postgres://svc:s3cret@db.internal/app', 'Not a SQLite database path: a postgres: address'],
    ['mysql://svc:s3/cr@et@db.internal/app.db', 'Database file not found: a mysql: address'],
    ['libsql://db.internal/app?authToken=s3cret', 'Not a SQLite database path: a libsql: address'],
    ['"postgres://svc:s3cret@db.internal/app"', NOT_SHOWN],
    ['svc:s3cret@db.internal/app', NOT_SHOWN],
    ['svc:s3cret', NOT_SHOWN],
    ['//svc:s3cret@db.internal/app', NOT_SHOWN],
    ['sqlite://svc:s3cret@db.internal/app', NOT_SHOWN],
    ['DATABASE_URL=postgres://svc:s3cret@db.internal/app', NOT_SHOWN],
    ['db.internal/app?authToken=s3cret', NOT_SHOWN],
    ['//svc:s3cret@db.internal/app.db', 'Database file not found: the value is not a file path'],
    ['./absent-47614.db', 'Database file not found: ./absent-47614.db'],
    ['./absent-47614', 'Not a SQLite database path: ./absent-47614'],
  ])('%s', async (url, line) => {
    vi.stubEnv('OS_DATABASE_URL', undefined);
    const out = await clean(['--database', url]);
    expect(out).toContain(line);
    expect(out).not.toMatch(/s3|svc|db\.internal/);
  });
});
