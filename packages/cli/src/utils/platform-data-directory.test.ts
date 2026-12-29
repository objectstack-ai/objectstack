// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { resolveProjectDatabaseUrl } from '@objectstack/runtime';
import { platformDataDirectory } from './platform-data-directory.js';

describe('the platform data directory', () => {
  const projectRoot = resolve('/srv/app');

  it('is the project\'s, and `OS_HOME` moves it', async () => {
    expect(await platformDataDirectory(projectRoot, {})).toBe(resolve(projectRoot, '.objectstack/data'));
    expect(await platformDataDirectory(projectRoot, { OS_HOME: '/var/lib/os' })).toBe(resolve('/var/lib/os/data'));
  });

  it('holds the default database, and a database named elsewhere does not move it', async () => {
    const directory = await platformDataDirectory(projectRoot, { OS_DATABASE_URL: 'file:/data/main.db' });
    expect(resolveProjectDatabaseUrl({ projectRoot, env: {} }).url).toBe(`file:${resolve(directory, 'objectstack.db')}`);
  });
});
