// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47614] `os db clean` refuses the URL of a retired engine in the words every
 * boot uses, and prints no part of it but the scheme.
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

describe('os db clean on a retired engine', () => {
  it.each([
    ['mongodb://', 'mongodb://svc:s3cret@docs.internal/app', retiredMongodbDriverMessage],
    ['mongodb+srv://', 'mongodb+srv://svc:s3cret@docs.internal/app', retiredMongodbDriverMessage],
    ['memory://', 'memory://app', retiredMemoryEngineMessage],
  ])('%s, from --database or OS_DATABASE_URL', async (scheme, url, message) => {
    for (const fromEnv of [false, true]) {
      const lines: string[] = [];
      for (const method of ['log', 'error', 'warn'] as const) {
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')); });
      }
      vi.stubEnv('OS_DATABASE_URL', fromEnv ? url : undefined);
      await expect(DbClean.run(fromEnv ? [] : ['--database', url], config)).rejects.toMatchObject({ oclif: { exit: 1 } });
      const out = lines.join('\n');
      expect(out).toContain(message(`A database URL with the "${scheme}" scheme`));
      expect(out).not.toMatch(/s3cret|docs\.internal/);
    }
  });
});
