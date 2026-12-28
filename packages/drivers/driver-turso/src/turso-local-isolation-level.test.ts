// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] The local transport answers for the isolation level it is asked for.
 * `TursoDriver.beginTransaction()` overrides `SqlDriver`'s and used to drop the
 * option, so a request nobody read looked granted.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsolationLevel } from '@objectstack/spec/shared';
import { TursoDriver } from './turso-driver.js';

describe('[#44872] TursoDriver, local transport', () => {
  let driver: TursoDriver;
  beforeEach(async () => {
    driver = new TursoDriver({ url: ':memory:' });
    await driver.connect();
  });
  afterEach(() => driver.disconnect());

  it('opens a transaction at a level it is asked for', async () => {
    const trx = await driver.beginTransaction({ isolationLevel: 'read_committed' });
    await driver.commit(trx);
  });

  it('refuses a name that is no level, so the request did reach the driver that opens it', async () => {
    await expect(driver.beginTransaction({ isolationLevel: 'read committed' as IsolationLevel }))
      .rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });
});
