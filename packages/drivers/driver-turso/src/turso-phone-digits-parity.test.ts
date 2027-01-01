// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A `PhoneDigits` comparand answers the same rows on the local and the remote transport. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PhoneDigits } from '@objectstack/spec/data';
import { TursoDriver } from './turso-driver.js';
import { asLibsqlClient, makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const OBJECT = { name: 'phone_digits', fields: { phone: { type: 'phone' } } };
const ROWS = [
  { id: 'bare', phone: '+12025550133' },
  { id: 'hyphens', phone: '+1 202-555-0112' },
  { id: 'brackets', phone: '(202) 555.0133' },
  { id: 'none', phone: null },
];

describe('PhoneDigits on TursoDriver, LOCAL and REMOTE', () => {
  let drivers: TursoDriver[] = [];
  let stub: LibsqlSqliteStub;

  beforeAll(async () => {
    const local = new TursoDriver({ url: ':memory:' });
    await local.initObjects([OBJECT]);
    stub = makeLibsqlSqliteStub();
    const remote = new TursoDriver({ url: 'libsql://phone-digits.turso.io', client: asLibsqlClient(stub) });
    await remote.connect();
    await remote.syncSchema(OBJECT.name, OBJECT);
    drivers = [local, remote];
    expect(drivers.map((d) => d.transportMode)).toEqual(['local', 'remote']);
    for (const driver of drivers) {
      for (const row of ROWS) await driver.create(OBJECT.name, { ...row }, { bypassTenantAudit: true });
    }
  });
  afterAll(async () => {
    for (const driver of drivers) await driver.disconnect();
    stub?.close();
  });

  it.each([
    ['2025550133', ['bare', 'brackets']],
    ['12025550133', ['bare']],
    ['2025550112', ['hyphens']],
    ['2025550199', []],
  ])('%s', async (digits, found) => {
    for (const driver of drivers) {
      expect(driver.supports.phoneDigitsMatch, driver.transportMode).toBe(true);
      const rows = await driver.find(OBJECT.name, { where: { phone: { $icontains: PhoneDigits.of(digits) } } } as never);
      expect(rows.map((row) => String(row.id)).sort(), driver.transportMode).toEqual(found);
    }
  });

  it('another operator, and a copy without the brand, are refused on both', async () => {
    for (const driver of drivers) {
      for (const phone of [{ $contains: PhoneDigits.of('202') }, { $icontains: { digits: '202' } }]) {
        await expect(driver.find(OBJECT.name, { where: { phone } } as never), driver.transportMode)
          .rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      }
    }
  });
});
